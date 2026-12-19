import { apiHandler } from '@/services/api-handler';
import { groupLockMessage } from '@/lib/support-lock';
import logger from '@/logger';
import { logAudit } from '@/lib/audit';
import { withRequestReceipt } from '@/services/request-receipt-service';
import { GraphProvider } from '@/lib/graph/graph.provider'
import { createGraphType, insertQl, queryQl, updateQl } from '@/lib/graph/graph.util'
import { BRANCH_FIELDS, CASH_COLLECTIONS_FIELDS, GROUP_FIELDS, LOAN_FIELDS } from '@/lib/graph.fields'
import { ENFORCE_CI_DOR_VALIDATION, validateDateOfRelease } from '@/lib/date-utils';
import { generateUUID } from '@/lib/utils'
import { filterGraphFields } from '@/lib/graph.functions';
import { savePendingLoans } from '../cash-collections/update-pending-loans';
import moment from 'moment';
import { getWeeklyMcbuTargetConfig } from '@/lib/mcbu-withdrawal-utils';
import { resolveWeeklyMcbuMinimum } from '@/lib/mcbu-target-utils';
import { resolveWeeklyScheduleType } from '@/lib/weekly-schedule';
import { R } from '@/lib/api/role-rules';

const graph = new GraphProvider();
const loansType = createGraphType("loans", LOAN_FIELDS)
const cashCollectionsType = createGraphType("cashCollections", CASH_COLLECTIONS_FIELDS)
const groupType =createGraphType("groups", GROUP_FIELDS)
const branchType = createGraphType("branches", BRANCH_FIELDS)

// CHANGED: previous-loan status each linked mode expects (mirrors the old AddUpdateLoanDrawer):
//   advance → client's previous loan is still 'active'
//   active  → client's previous loan is 'completed'
//   reloan  → LOR "Reloan" action: previous loan is 'completed'
const EXPECTED_PREV_STATUS = { advance: 'active', active: 'completed', reloan: 'completed' };
// CHANGED: a status mismatch is log-only until it has been watched in production.
// Set ENFORCE_PREV_LOAN_STATUS=true to reject instead.
const ENFORCE_PREV_LOAN_STATUS = process.env.ENFORCE_PREV_LOAN_STATUS === 'true';
// CHANGED: cycle > 1 saved with no mode/oldLoanId (an unlinked reloan) is log-only too.
// Set ENFORCE_PREV_LOAN_LINK=true to reject instead.
const ENFORCE_PREV_LOAN_LINK = process.env.ENFORCE_PREV_LOAN_LINK === 'true';

export default apiHandler({
    // a resend from the staff app with the same X-Request-Id gets the first answer back
    post: withRequestReceipt('loans/save', save)
}, { roles: R.BM_LO });

async function save(req, res) {
    const user_id = req?.auth?.sub;
    const mutationList = [];
    const addToMutationList = addToList => mutationList.push(addToList(`bulk_update_${mutationList.length}`));
    let response = {};
    let processingFailed = false;

    const loanData = req.body;
    const [dbGroup] = (await graph.query(queryQl(groupType(), {
        where: { _id: { _eq: loanData.groupId } }
    }))).data?.groups ?? [];

    const lockMsg = await groupLockMessage(loanData.groupId, user_id);
    if (lockMsg) { res.send({ error: true, message: lockMsg }); return; }

    if (!dbGroup?.loanOfficerId) {
        res.send({ error: true, message: 'Group or its Loan Officer could not be resolved.' });
        return;
    }
        const group = dbGroup;
    loanData.loId      = dbGroup.loanOfficerId;
    loanData.occurence = dbGroup.occurence;
    loanData.groupName = dbGroup.name;
    loanData.branchId  = dbGroup.branchId;

    // CHANGED: the group is the source of truth for weekly schedule type.
    // Never persist a client-supplied value (it can come from stale LO state).
    loanData.weeklyScheduleType = dbGroup.occurence === 'weekly'
        ? resolveWeeklyScheduleType(dbGroup)
        : null;

    if (dbGroup.occurence === 'weekly') {
        const expectedTerms = loanData.weeklyScheduleType === 'accelerated' ? 12 : 24;
        if (Number(loanData.loanTerms) !== expectedTerms) {
            logger.warn({
                user_id,
                page: `Saving Loan: ${loanData.clientId}`,
                message: 'Weekly loanTerms does not match group schedule',
                groupId: dbGroup._id,
                scheduleType: loanData.weeklyScheduleType,
                expectedTerms,
                received: loanData.loanTerms
            });
            res.send({
                error: true,
                message: "Loan terms don't match this group's weekly schedule. Please reload the page and try again."
            });
            return;
        }
    }

    let mode;
    let oldLoanId;
    const currentDate = loanData.currentDate;
    const ciApprovedDate = loanData.ciApprovedDate;
    const mcbuTargetConfig = await getWeeklyMcbuTargetConfig();

    delete loanData.currentDate;
    delete loanData.group;
    delete loanData.groupStatus;
    delete loanData.pendings;
    delete loanData.origin;

    if (loanData.hasOwnProperty('mode')) {
        mode = loanData.mode;
        oldLoanId = loanData.oldLoanId;
        delete loanData.mode;
        delete loanData.oldLoanId;
        delete loanData.groupCashCollections;
        delete loanData.loanOfficer;
    }

    logger.debug({user_id, page: `Saving Loan: ${loanData.clientId}`, mode: mode, data: loanData});

    // ── CHANGED: previous-loan link validation ────────────────────────────────
    // A linked mode must carry an oldLoanId that belongs to this client.
    // A loan with cycle > 1 and no link is an unlinked reloan (prevLoanId null, old loan never
    // handled by update-pending-loans on release day) — the bug this block exists to catch.
    const expectedPrevStatus = EXPECTED_PREV_STATUS[mode];
    if (expectedPrevStatus) {
        if (!oldLoanId) {
            res.send({
                error: true,
                message: 'Previous loan link is missing. Please reload the page and try again.'
            });
            return;
        }

        const prevLoan = (await graph.query(queryQl(loansType(), {
            where: { _id: { _eq: oldLoanId } }
        }))).data?.loans?.[0];

        if (!prevLoan || prevLoan.clientId !== loanData.clientId) {
            logger.debug({user_id, page: `Saving Loan: ${loanData.clientId}`, message: 'Previous loan not found for this client', mode, oldLoanId});
            res.send({
                error: true,
                message: 'Previous loan not found for this client. Please refresh the page and try again.'
            });
            return;
        }

        if (prevLoan.status !== expectedPrevStatus) {
            logger.warn({user_id, page: `Saving Loan: ${loanData.clientId}`, message: 'Previous loan status mismatch', mode, oldLoanId, expected: expectedPrevStatus, found: prevLoan.status});
            if (ENFORCE_PREV_LOAN_STATUS) {
                res.send({
                    error: true,
                    message: `Previous loan is ${prevLoan.status}, expected ${expectedPrevStatus} for this loan type. Please refresh the page and try again.`
                });
                return;
            }
        }

        if (Number(prevLoan.slotNo) !== Number(loanData.slotNo) || prevLoan.groupId !== loanData.groupId) {
            logger.warn({user_id, page: `Saving Loan: ${loanData.clientId}`, message: 'Slot/group differs from previous loan', mode, oldLoanId,
                prev: { slotNo: prevLoan.slotNo, groupId: prevLoan.groupId },
                next: { slotNo: loanData.slotNo, groupId: loanData.groupId } });
        }
    } else if (Number(loanData.loanCycle) > 1) {
        logger.warn({user_id, page: `Saving Loan: ${loanData.clientId}`, message: 'Loan cycle > 1 saved without mode/oldLoanId', loanCycle: loanData.loanCycle});
        if (ENFORCE_PREV_LOAN_LINK) {
            res.send({
                error: true,
                message: 'Previous loan link is missing. Please reload the page and try again.'
            });
            return;
        }
    }

    // ── Idempotency guard: block duplicate advance/reloan submissions ──────────
    // Prevents a double-click, retry, or accidental resubmit from creating a
    // second loan for the same client advancing from the same old loan.
    // Without this, two loans get created, and the setTimeout-driven call to
    // transactions/cash-collections/update-pending-loans fires twice — racing
    // against each other and against the real daily collection save, which is
    // what corrupted both loans' status in the incident this guard is fixing.
    if ((mode === 'reloan' || mode === 'advance' || mode === 'active') && oldLoanId) {
        const duplicateInProgress = (await graph.query(queryQl(loansType(), {
          where: {
            clientId:   { _eq: loanData.clientId },
            prevLoanId: { _eq: oldLoanId },
            status:     { _in: ['pending', 'active'] },
          }
        }))).data?.loans;

        if (duplicateInProgress?.length > 0) {
            res.send({
                error: true,
                message: `A loan advancing from this client's existing loan was already created (PN: ${duplicateInProgress[0].pnNumber || duplicateInProgress[0]._id}). Please refresh the page before retrying.`
            });
            return;
        }
    }

    // ── Unstarted-reloan guard ────────────────────────────────────────────────
    // Incident 2026-11-25 (slots 1 and 10, KIA): a client got a reloan, and before that reloan
    // had a single payment a SECOND loan was created from it (prevLoanId = the first reloan).
    // The duplicate guard above misses this (different oldLoanId), and pendingExist misses it too
    // (the first reloan was already active). Releasing the second loan then closed the first one
    // through update-pending-loans, and the new loan was saved with loanCycle 0.
    // A reloan that has not collected anything yet cannot be paid off or advanced: edit or reject
    // it instead.
    if ((mode === 'reloan' || mode === 'advance' || mode === 'active') && oldLoanId) {
        const oldLoan = (await graph.query(queryQl(loansType(), {
            where: { _id: { _eq: oldLoanId } }
        }))).data?.loans?.[0];

        const oldLoanIsUnstartedReloan = !!oldLoan
            && !!oldLoan.prevLoanId
            && ['pending', 'active'].includes(oldLoan.status)
            && !(Number(oldLoan.noOfPayments) > 0);

        if (oldLoanIsUnstartedReloan) {
            logger.warn({user_id, page: `Saving Loan: ${loanData.clientId}`, message: 'Loan requested from a reloan that has no payment yet', mode, oldLoanId, oldLoanStatus: oldLoan.status, oldLoanPrevLoanId: oldLoan.prevLoanId});
            logAudit(req, {
                action: 'LOAN_BLOCKED', category: 'LOAN', severity: 'WARNING',
                entityType: 'loan', entityId: oldLoan._id, clientId: loanData.clientId, branchId: loanData.branchId,
                description: 'Loan creation blocked: the current loan is a reloan with no payment yet',
                metadata: { reason: 'unstarted_reloan', mode, oldLoanId, oldLoanStatus: oldLoan.status, oldLoanPrevLoanId: oldLoan.prevLoanId, ciReferenceCode: loanData.ciReferenceCode || null },
            });
            res.send({
                error: true,
                message: `The client's current loan (PN: ${oldLoan.pnNumber || oldLoan._id}) is a reloan that has no payment yet, so a new loan cannot be created from it. Edit or reject that loan instead.`
            });
            return;
        }
    }

    // ── One approved CI backs one live loan ───────────────────────────────────
    // Incident 2026-11-25: the same CI reference (CI-B128-20261125-B53F2D / -B5210F) was used for the
    // first reloan and again for a second one created minutes later. The CI page already refuses a
    // second loan for a CI that has one (CIPromotedClientBanner linkedLoan); the Add Loan page and this
    // endpoint did not. A rejected loan frees its CI; closed loans belong to an earlier cycle.
    if (loanData.ciReferenceCode) {
        const liveLoanOnCi = (await graph.query(queryQl(loansType(), {
            where: {
                ciReferenceCode: { _eq: loanData.ciReferenceCode },
                clientId:        { _eq: loanData.clientId },
                status:          { _in: ['pending', 'active', 'completed'] },
            }
        }))).data?.loans?.[0];

        if (liveLoanOnCi) {
            logger.warn({user_id, page: `Saving Loan: ${loanData.clientId}`, message: 'CI already has a live loan', ciReferenceCode: loanData.ciReferenceCode, existingLoanId: liveLoanOnCi._id, existingStatus: liveLoanOnCi.status});
            logAudit(req, {
                action: 'LOAN_BLOCKED', category: 'LOAN', severity: 'WARNING',
                entityType: 'loan', entityId: liveLoanOnCi._id, clientId: loanData.clientId, branchId: loanData.branchId,
                description: 'Loan creation blocked: this CI already has a live loan',
                metadata: { reason: 'ci_has_live_loan', ciReferenceCode: loanData.ciReferenceCode, existingLoanId: liveLoanOnCi._id, existingStatus: liveLoanOnCi.status, mode, oldLoanId: oldLoanId || null },
            });
            res.send({
                error: true,
                message: `This CI (${loanData.ciReferenceCode}) already has a ${liveLoanOnCi.status} loan (PN: ${liveLoanOnCi.pnNumber || liveLoanOnCi._id}). Reject or correct that loan instead of creating a new one.`
            });
            return;
        }
    }

    // ── v2 Date of Release validation — server-side source of truth ────────
    // Client-side already checked this (AddLoanPage.js); this is the real
    // enforcement layer since the client check can be bypassed by a direct
    // API call.
        if (ENFORCE_CI_DOR_VALIDATION && loanData.branchId && loanData.dateOfRelease && group?.occurence) {
        const [branch] = (await graph.query(queryQl(branchType(), {
            where: { _id: { _eq: loanData.branchId } }
        }))).data?.branches ?? [];

        if (branch?.clientFlowVersion === 'v2') {
            if (!ciApprovedDate) {
                res.send({
                    error: true,
                    fields: ['dateOfRelease'],
                    message: 'CI approval date is missing — cannot validate Date of Release.',
                });
                return;
            }

            const { valid, earliestDOR } = validateDateOfRelease(
                loanData.dateOfRelease, ciApprovedDate, group.occurence
            );
            if (!valid) {
                res.send({
                    error: true,
                    fields: ['dateOfRelease'],
                    message: `Invalid Date of Release. Earliest allowed date is ${earliestDOR}.`,
                });
                return;
            }
        }
    }

    const spotExist = (await graph.query(queryQl(loansType(), {
      where: {
        slotNo:   { _eq:  loanData.slotNo   },
        groupId:  { _eq:  loanData.groupId  },
        status:   { _in:  ['active', 'completed', 'pending'] },
        clientId: { _neq: loanData.clientId },   // exclude client's own loans
      }
    }))).data?.loans;

    const pendingExist = (await graph.query(queryQl(loansType(), {
      where: {
        slotNo: { _eq: loanData.slotNo },
        clientId: { _eq: loanData.clientId },
        status: { _eq: 'pending' }
      }
    }))).data?.loans;
      
    const groupCashCollections = (await graph.query(queryQl(cashCollectionsType(), {
      where: {
        groupId: { _eq: loanData.groupId },
        dateAdded: { _eq: currentDate },
      }
    }))).data?.cashCollections;

    const groupStatus = groupCashCollections.length === 0 || groupCashCollections.some(cc => cc.groupStatus === 'pending') ? 'pending' : 'closed';
    const hasExistingCC = groupCashCollections.some(cc => cc.clientId === loanData.clientId && cc.status === 'completed');

    if ((mode !== 'reloan' && mode !== 'advance' && mode !== 'active') && spotExist.length > 0) {
        response = {
            error: true,
            fields: [['slotNo']],
            message: `Slot Number ${loanData.slotNo} is already taken in group ${loanData.groupName}`
        };
    } else if (pendingExist.length > 0) {
        response = {
            error: true,
            fields: [['clientId']],
            message: `Client has a PENDING release already!`
        };
    } else {
        const loans = (await graph.query(queryQl(loansType(), {
          where: {
            clientId: { _eq: loanData.clientId },
            status: { _eq: 'active' }
          }
        }))).data?.loans;

        if (loans.length > 0 && mode !== 'advance') {
            response = {
                error: true,
                fields: ['clientId'],
                message: `Client ${loanData.fullName} already have an active loan`
            };
        } else {
            let finalData = {...loanData};
            if (finalData?.groupLeader) {
                finalData.mcbu = finalData.mcbu > 0 ? finalData.mcbu : 0;
                finalData.mcbuCollection = finalData.mcbu > 0 ? finalData.mcbu : 0;
            } else if (finalData.occurence === 'weekly' && group.weeklyScheduleType === 'standard') {
                const weeklyMcbuMin = resolveWeeklyMcbuMinimum(mcbuTargetConfig, group.weeklyScheduleType);
                if (finalData.loanCycle === 1) {
                    finalData.mcbu = finalData.mcbu > 0 ? finalData.mcbu : weeklyMcbuMin;
                    finalData.mcbuCollection = finalData.mcbu > 0 ? finalData.mcbu : weeklyMcbuMin;
                }
                finalData.mcbuTarget = weeklyMcbuMin;
            }

            if (mode === 'reloan') {
                finalData.modifiedDateTime = new Date();
            }

            // coMaker = slot number (integer), coMakerId = client UUID
            // Keep coMaker as integer — do NOT toString() it
            finalData.coMaker = finalData.coMaker?.toString() || null;
            finalData.slotNo = finalData.slotNo ? parseInt(finalData.slotNo) : null;
            finalData.dateAdded = finalData.dateAdded ||currentDate || moment(new Date()).format('YYYY-MM-DD');

            delete finalData.currentReleaseAmount;
            delete finalData.currentDate;
            // if (finalData?.loanFor == 'tomorrow') {
            //     let dateOfRelease = finalData.dateOfRelease;
            //     const dayName = moment(dateOfRelease).format('dddd');
                // if (dayName == 'Saturday') {
                //     dateOfRelease = moment(dateOfRelease).add(2, 'days').format('YYYY-MM-DD');
                // } else if (dayName == 'Sunday') {
                //     dateOfRelease = moment(dateOfRelease).add(1, 'days').format('YYYY-MM-DD');
                // }
                
            //     // finalData.dateOfRelease = tomorrowDate;
            //     finalData.admissionDate = dateOfRelease;
            //     finalData.dateGranted = dateOfRelease;
            // } else {
            //     finalData.dateOfRelease = finalData.admissionDate;
            // }

            finalData.prevLoanId = oldLoanId;

            if (finalData.startDate == null || finalData.startDate === '') {
                finalData.startDate = moment(finalData.dateOfRelease).add(1, 'days').format('YYYY-MM-DD');
            }

            if (mode == 'advance' || mode == 'active') {
                finalData.advanceTransaction = true;
            }

            logger.debug({user_id, page: `Saving Loan: ${loanData.clientId}`, message: 'Final Data', data: finalData});

            const loanId = generateUUID();
            addToMutationList(alias => insertQl((loansType(alias)), {
                objects: [filterGraphFields(LOAN_FIELDS, {
                  ...finalData,
                  _id: loanId,
                  dateGranted: currentDate,
                  insertedDateTime: new Date()
                })]
              }));

            if (mode === 'reloan' && !!oldLoanId) {
                await updateLoan(user_id, oldLoanId, finalData, currentDate, mode, addToMutationList);
            } else if ((mode === 'advance' || mode === 'active')) {
                await updateLoan(user_id, oldLoanId, finalData, currentDate, mode, addToMutationList);
            }
            // noOfClients / availableSlots / status of the group are maintained by the DB trigger
            // (refresh_group_slots, migrations 011 + 014). Do not write them from here.

            if (mode !== 'advance' && mode !== 'active' && finalData?.loanFor !== 'tomorrow' && finalData.loanCycle > 1) {
                const reloan = mode === 'reloan';
                await saveCashCollection(user_id, loanData, reloan, group, loanId, currentDate, groupStatus, mcbuTargetConfig, addToMutationList);
            }

            const mutationResult = await graph.mutation(
                ... mutationList
            );
            if (mutationResult?.errors?.length) {
                logger.error({ user_id, page: `Saving Loan: ${loanData.clientId}`, errors: mutationResult.errors });
                res.send({ error: true, message: 'Failed to save the loan. Please try again.' });
                return;
            }

            const [loan] = (await graph.query(queryQl(loansType(), { where: { _id: { _eq: loanId } } }))).data.loans;
            const releasesToday = moment(finalData.dateOfRelease).format('YYYY-MM-DD')
                === moment(currentDate).format('YYYY-MM-DD');
            logger.info({ user_id, page: `Saving Loan: ${loanData.clientId}`, message: 'Creation-time processing check',
                hasExistingCC, releasesToday, groupStatus, mode, loanId });
            if (hasExistingCC && releasesToday) {
                try {
                    await savePendingLoans(user_id, [finalData], loanId);
                } catch (err) {
                    processingFailed = true;
                    logger.error({ user_id, loanId, page: `Saving Loan: ${loanData.clientId}`,
                        message: 'savePendingLoans failed after the loan was saved', error: err.message });
                }
            }

            // ── Co-maker duplicate check — post-insert ────────────────────────
            // Flag if the same coMakerId is used on another pending/active loan
            // in the same group (excluding this loan just created)
            if (finalData.coMakerId && finalData.groupId) {
                const coMakerDupes = (await graph.query(queryQl(loansType(), {
                    where: {
                        groupId:   { _eq: finalData.groupId },
                        coMakerId: { _eq: finalData.coMakerId },
                        status:    { _in: ['pending', 'active'] },
                        _id:       { _neq: loanId },
                    }
                }))).data?.loans ?? [];

                if (coMakerDupes.length > 0) {
                    // Non-blocking — flag the loan and let client show warning
                    await graph.mutation(
                        updateQl(loansType('flag_comaker'), {
                            where: { _id: { _eq: loanId } },
                            set: { coMakerDuplicate: true },
                        })
                    );
                    response = {
                        success: true,
                        loan: { ...loan, coMakerDuplicate: true },
                        coMakerDuplicateWarning: true,
                        coMakerDuplicateLoans: coMakerDupes.map(l => ({
                            _id:      l._id,
                            fullName: l.fullName,
                            slotNo:   l.slotNo,
                            pnNumber: l.pnNumber,
                            status:   l.status,
                        })),
                    };
                } else {
                    response = { success: true, loan };
                }
            } else {
                response = { success: true, loan };
            }
        }
    }

    if (processingFailed && response.success) response.processingFailed = true;
    if (response?.success && response.loan) {
        logAudit(req, {
            action: 'LOAN_CREATED',
            category: 'LOAN',
            entityType: 'loan',
            entityId: response.loan._id,
            clientId: response.loan.clientId,
            branchId: response.loan.branchId,
            description: `Loan application created (cycle ${response.loan.loanCycle}, slot ${response.loan.slotNo})`,
            afterData: { status: response.loan.status, loanCycle: response.loan.loanCycle, groupId: response.loan.groupId, loanTerms: response.loan.loanTerms },
            metadata: { processingFailed: !!processingFailed },
        });
    }
    res.send(response);
}


async function updateLoan(user_id, loanId, loanData, currentDate, mode, addToMutationList) {
    let loan = (await graph.query(queryQl(loansType(), { where: { _id: { _eq: loanId }}}))).data?.loans;
    logger.debug({user_id, page: `Updating Old Loan: ${loanId}`, mode: mode, data: loan});
    if (loan.length > 0) {
        loan = loan[0];

        delete loan.loanOfficer;
        delete loan.groupCashCollections;

        if (mode === 'advance' || mode === 'active') {
            // only flag the old loan; don't rewrite the whole row from a stale read
            addToMutationList(alias => updateQl(loansType(alias), {
                set: { advance: true, advanceDate: currentDate },
                where: { _id: { _eq: loanId } },
            }));
            return;
        } else {
            loan.mcbu = loan.mcbu - loanData.mcbu;
            loan.status = 'closed';
            logger.debug({user_id, page: `Updating Cash Collection: ${loanId}`, data: loan});
            addToMutationList(alias => updateQl(cashCollectionsType(alias), {
                set: { status: 'closed' },
                where: {
                  clientId: { _eq: loan.clientId },
                  dateAdded: { _eq: currentDate },
                }
              }));
        }

        addToMutationList(alias => updateQl(loansType(alias), {
          set: filterGraphFields(LOAN_FIELDS, { ...loan }),
          where: { _id: { _eq: loanId } },
        }));
    }
}

async function saveCashCollection(user_id, loan, reloan, group, loanId, currentDate, groupStatus, mcbuTargetConfig, addToMutationList) {
    const currentReleaseAmount = loan.amountRelease;

    const cashCollection = (await graph.query(queryQl(cashCollectionsType(), {
      where: {
        clientId: { _eq: loan.clientId },
        dateAdded: { _eq: currentDate },
      }
    }))).data?.cashCollections;

    logger.debug({user_id, page: `Saving Cash Collection: ${loanId}`, cashCollection: cashCollection});
    if (cashCollection.length === 0) {
        let mcbu = 0;
        let mcbuCol = 0;
        if (loan?.groupLeader) {
            mcbu = loan.mcbu > 0 ? loan.mcbu : 0;
            mcbuCol = loan.mcbu > 0 ? loan.mcbu : 0;
        }

        if (loan.loanCycle == 1) {
            groupStatus = 'closed';
            if (loan?.groupLeader) {
                mcbu = loan.mcbu > 0 ? loan.mcbu : 0;
                mcbuCol = loan.mcbu > 0 ? loan.mcbu : 0;
            } else if (loan.occurence == 'weekly' && group.weeklyScheduleType === 'standard') {
                const weeklyMcbuMin = resolveWeeklyMcbuMinimum(mcbuTargetConfig, group.weeklyScheduleType);
                mcbu = loan.mcbu > 0 ? loan.mcbu : weeklyMcbuMin;
                mcbuCol = loan.mcbu > 0 ? loan.mcbu : weeklyMcbuMin;
            }
        }

        let data = {
            loanId: loanId,
            branchId: loan.branchId,
            groupId: loan.groupId,
            groupName: loan.groupName,
            loId: loan.loId,
            clientId: loan.clientId,
            slotNo: loan.slotNo,
            loanCycle: loan.loanCycle,
            mispayment: 'false', // TODO confirm with donie if needs to be a boolean, migrated data has mixed types
            mispaymentStr: 'No',
            collection: 0,
            excess: loan.excess,
            total: 0,
            noOfPayments: 0,
            activeLoan: 0,
            targetCollection: 0,
            amountRelease: 0,
            loanBalance: 0,
            paymentCollection: 0,
            occurence: group.occurence,
            currentReleaseAmount: currentReleaseAmount,
            fullPayment: loan.fullPayment,
            mcbu: mcbu,
            mcbuCol: mcbuCol,
            mcbuWithdrawal: 0,
            mcbuReturnAmt: 0,
            remarks: '',
            status: loan.status,
            dateAdded: currentDate,
            insertedDateTime: new Date(),
            groupStatus: groupStatus,
            admissionCollection: loan.admissionCollection,
            lrfCollection: loan.lrfCollection,
            cbhbCollection: loan.cbhbCollection,
            addHospitalization: loan.addHospitalization,
            otherPassbookCollection: loan.otherPassbookCollection,
            otherPictureCollection: loan.otherPictureCollection,
            csf: loan.csf,
            csfCollection: loan.csfCollection,
            csfWithdrawal: loan.csfWithdrawal,
            csfReturnAmt: loan.csfReturnAmt,
            origin: 'automation-loan'
        };

        if (data.occurence === 'weekly' && group.weeklyScheduleType === 'standard') {
            data.mcbuTarget = resolveWeeklyMcbuMinimum(mcbuTargetConfig, group.weeklyScheduleType);
            data.groupDay = group.day;

            if (!reloan && data.loanCycle !== 1) {
                data.mcbuCol = loan.mcbu ? loan.mcbu : 0;
            }
        }

        if (loan.status === 'reject') {
            data.rejectReason = loan.rejectReason;
        }
        logger.debug({user_id, page: `Saving Cash Collection: ${loan.clientId}`, data: data});
        addToMutationList(alias => insertQl(cashCollectionsType(alias), { objects: [filterGraphFields(CASH_COLLECTIONS_FIELDS, {
            ...data,
            _id: generateUUID(),
        })]}));
    } else {
        logger.debug({user_id, page: `Updating Loan: ${loan.clientId}`});

        addToMutationList(alias => updateQl(cashCollectionsType(alias), {
          set: {
            currentReleaseAmount: currentReleaseAmount,
            status: loan.status,
            modifiedBy: "automation-loan",
            modifiedDateTime: new Date(),
            admissionCollection: loan.admissionCollection,
            lrfCollection: loan.lrfCollection,
            cbhbCollection: loan.cbhbCollection,
            addHospitalization: loan.addHospitalization,
            otherPassbookCollection: loan.otherPassbookCollection,
            otherPictureCollection: loan.otherPictureCollection,
          },
          where: {
            _id: { _eq: cashCollection[0]._id }
          }
        }));
    }
}