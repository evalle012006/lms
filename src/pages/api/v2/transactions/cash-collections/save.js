//src/pages/api/v2/transactions/cash-collections/save.js
import { CASH_COLLECTIONS_FIELDS, CLIENT_FIELDS, DENOMINATION_FIELDS, GROUP_FIELDS, LOAN_FIELDS } from '@/lib/graph.fields';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, insertQl, queryQl, updateQl } from '@/lib/graph/graph.util';
import { generateUUID, safeNumber } from '@/lib/utils';
import logger from '@/logger';
import { apiHandler } from '@/services/api-handler';
import { savePendingLoans } from './update-pending-loans';
import { findGroups, findUserById, findBranches } from '@/lib/graph.functions';
import { isNotificationEnabled, notifyLoanOffset } from '@/lib/notification-service';
import { isOffsetTransaction, hasInvalidOffsetSavings, NEGATIVE_OFFSET_SAVINGS_MESSAGE } from '@/lib/collection-rules';
import { validateUnclaimedOffsetFromLoan } from '@/lib/unclaimed-calculations';
import { R } from '@/lib/api/role-rules';

const graph = new GraphProvider();
const COLLECTION_TYPE = createGraphType('cashCollections', '_id')
const LOAN_TYPE = createGraphType('loans', `${LOAN_FIELDS}`)
const CLIENT_TYPE = createGraphType('client', `${CLIENT_FIELDS}`);
const GROUP_TYPE = createGraphType('groups', `${GROUP_FIELDS}`)
const DENOMINATION_TYPE = createGraphType('denomination', `${DENOMINATION_FIELDS}`);

export default apiHandler({
    post: save
}, { roles: R.BM_LO });

/**
 * Create notification for loan offset
 * @param {Object} collection - Cash collection data
 * @param {Object} loan - Loan data (if available)
 * @param {string} user_id - User ID who processed the offset
 */
async function createOffsetNotification(collection, loan, user_id) {
    try {
        const user = await findUserById(user_id);
        const branches = await findBranches({ _id: { _eq: collection.branchId } });
        const branch = branches?.[0];

        if (branch) {
            await notifyLoanOffset({
                clientName: loan?.fullName || collection.fullName,
                clientId: collection.clientId,
                loanId: collection.loanId,
                previousBalance: collection.prevData?.loanBalance || loan?.loanBalance || 0,
                groupId: collection.groupId,
                branchId: collection.branchId,
                areaId: branch.areaId,
                regionId: branch.regionId,
                divisionId: branch.divisionId,
                loId: collection.loId,
                createdBy: user?._id || user_id,
                createdByName: user ? `${user.firstName} ${user.lastName}` : 'System'
            });

            logger.debug({
                user_id,
                page: 'Cash Collection Save',
                message: 'Notification created for loan offset',
                loanId: collection.loanId,
                clientId: collection.clientId
            });
        }
    } catch (error) {
        logger.error({
            user_id,
            page: 'Cash Collection Save',
            message: 'Failed to create offset notification',
            error: error.message
        });
    }
}

async function validateOffsetSavingsBeforeSave(rows) {
    const candidates = (rows || []).filter(row =>
        row &&
        row.status !== 'totals' &&
        isOffsetTransaction(row)
    );

    if (candidates.length === 0) {
        return [];
    }

    const loanIds = [
        ...new Set(
            candidates
                .map(row => row.loanId)
                .filter(Boolean)
        )
    ];

    const loans = loanIds.length > 0
        ? await graph.query(
            queryQl(
                createGraphType(
                    'loans',
                    '_id mcbu csf status loanBalance'
                )('offset_savings_loans'),
                {
                    where: {
                        _id: {
                            _in: loanIds
                        }
                    }
                }
            )
        ).then(result => {
            if (
                result.errors?.length ||
                !Array.isArray(
                    result.data?.offset_savings_loans
                )
            ) {
                throw new Error(
                    'Unable to verify offset savings balances.'
                );
            }

            return result.data.offset_savings_loans;
        })
        : [];

    const loanById = new Map(
        loans.map(loan => [loan._id, loan])
    );

    const violations = [];

    for (const row of candidates) {
        const loan = loanById.get(row.loanId);

        const name =
            row.fullName ||
            row.name ||
            'Client';

        if (!loan) {
            violations.push({
                code: 'OFFSET_LOAN_NOT_FOUND',
                loanId: row.loanId,
                clientId: row.clientId,
                name,
                message:
                    `${name}: Unable to verify the client loan. Please refresh the page.`
            });

            continue;
        }

        if (
            hasInvalidOffsetSavings(row, loan) ||
            hasInvalidOffsetSavings(row) ||
            (
                row.prevData &&
                hasInvalidOffsetSavings(row, row.prevData)
            )
        ) {
            violations.push({
                code: 'OFFSET_NEGATIVE_SAVINGS',
                loanId: row.loanId,
                clientId: row.clientId,
                name,
                message:
                    `${name}: ${NEGATIVE_OFFSET_SAVINGS_MESSAGE}`
            });

            continue;
        }

        const remark = typeof row.remarks === 'string'
            ? row.remarks
            : row.remarks?.value;

        if (remark === 'offset-unclaimed') {
            const validation = validateUnclaimedOffsetFromLoan(
                row,
                loan
            );

            if (!validation.valid) {
                violations.push({
                    code: validation.code,
                    loanId: row.loanId,
                    clientId: row.clientId,
                    name,
                    mcbu: loan.mcbu,
                    csf: loan.csf,
                    loanBalance: loan.loanBalance,
                    unclaimedAmount:
                        validation.amounts?.unclaimedAmount,
                    message: `${name}: ${validation.message}`,
                });

                continue;
            }
        }
    }

    return violations;
}

async function save(req, res) {
    const user_id = req?.auth?.sub;
    let response = {};
    let statusCode = 200;
    let data = req.body;
    const currentDate = data.currentDate;
    const currentTime = data.currentTime;
    data.collection = JSON.parse(data.collection);

    try {
        const offsetViolations =
            await validateOffsetSavingsBeforeSave(
                data.collection
            );

        if (offsetViolations.length > 0) {
            return res.status(400).json({
                success: false,
                error: true,
                message: offsetViolations
                    .map(item => item.message)
                    .join('\n'),
                violations: offsetViolations
            });
        }
    } catch (error) {
        logger.error({
            user_id,
            page: 'Cash Collection Offset Validation',
            message: error.message,
            stack: error.stack
        });

        return res.status(500).json({
            success: false,
            error: true,
            message:
                'Unable to verify offset savings balances. Please try again.'
        });
    }
    const overallTotalNetCollection = data.overallTotalNetCollection || 0;
    const isNotificationEnabledFlag = await isNotificationEnabled();

    const mutationQl = [];

    if (data.collection.length > 0) {
        let existCC = [];
        let newCC = [];
        // let prevCommpleted = [];

        logger.debug({user_id, page: `Saving Cash Collection - Group ID: ${data.collection[0]?.groupId}`});
        const promiseData = data.collection.map(async cc => {
            if (cc.status !== "totals") {

                let collection = JSON.parse(JSON.stringify(cc))
                delete collection.reverted;

                // get loan snapshot
                let [loan] = await graph.query(queryQl(LOAN_TYPE('loans'), { where: { _id: { _eq: collection.loanId } } })).then(res => res.data.loans);
                const loan_history = {
                    loan_id: loan._id,
                    client_id: loan.clientId,
                    user_id: user_id,
                    data: loan
                };

                mutationQl.push(
                    insertQl(createGraphType('loans_history', `_id`)('loans_history_' + (mutationQl.length + 1)), {
                        objects: [loan_history]
                    })
                );

                // collection.latePayment = (timeArgs[1] == 'PM' && timeArgs[0].startsWith('6')) ? true : false;
                collection.timeAdded = currentTime;

                if (cc.occurence === "weekly") {
                    if (collection.remarks && (collection.remarks.value?.startsWith('excused-') || collection.remarks.value === 'delinquent')) {
                        collection.mcbuTarget = 0;
                    } else {
                        collection.mcbuTarget = 50;
                    }
                }

                if (collection.status === 'completed' && collection.loanBalance <= 0 && collection?.remarks?.value !== 'offset-matured-pd') {
                    collection.pastDue = 0;
                }

                if (collection.remarks?.value == 'matured-past due') {
                    collection.mispayment = false;
                }

                if (collection.remarks && (collection.remarks.value === 'offset-matured-pd' || collection.remarks?.value == 'matured-past due')) {
                    collection.maturedPD = true;
                }

                if (collection.remarks?.value === 'offset-matured-pd') {
                    collection.pastDue = 0;
                }

                if (!collection.transferId) {
                    collection.transfer = false;
                    collection.transferred = false;
                }

                // MCBU interest is never allowed on an offset (offset-*, delinquent-offset, ...)
                if (String(collection?.remarks?.value ?? collection?.remarks ?? '').toLowerCase().includes('offset')) {
                    collection.mcbuInterest = 0;
                    collection.mcbuInterestFlag = false;
                }

                if (collection.loanBalance <= 0) {
                    if (collection.occurence == 'daily') {
                        collection.noOfPayments = 60;
                        // if (collection.mcbu % 600 !== 0 && collection.remarks?.value == 'reloaner-cont'
                        //     && !collection.mcbuWithdrawalFlag && collection.mcbuWithdrawal == 0
                        //     && collection.fullPaymentDate == currentDate) {
                        //     const remainder = collection.mcbu % 600;
                        //     collection.mcbu += (600 - remainder);
                        // }

                        if (!collection.mcbuInterestFlag) {
                            collection.mcbuInterest = 0;
                        }
                    } else {
                        collection.noOfPayments = 24;
                    }
                }

                // possible issue with completed and null loan and reloan fullpayment date
                if (collection.status === 'completed' || (collection.status == 'pending' && collection.loanCycle > 1) || collection.status === 'closed') {
                    collection.fullPaymentDate = (collection.fullPaymentDate || collection.fullPaymentDate == "") ? collection.fullPaymentDate : currentDate;
                }

                if (collection.status === 'completed' && (collection?.remarks?.value?.startsWith('offset') || collection.mcbuReturnAmt > 0)) {
                    collection.status = "closed";
                    if (isNotificationEnabledFlag && collection?.remarks?.value?.startsWith('offset')) {
                        // Use IIFE to handle async notification without blocking
                        (async () => {
                            await createOffsetNotification(collection, loan, user_id);
                        })();
                    }
                }

                // let activeLoan = collection?.activeLoan;
                // if (collection.status != 'pending' && collection.activeLoan == 0) {
                //     activeLoan = collection?.prevData?.activeLoan ? collection.prevData?.activeLoan : 0;
                // }

                logger.debug({user_id, page: `Saving Cash Collection - Group ID: ${data.collection[0]?.groupId}`, currentDate: currentDate, data: collection});
                if (collection.hasOwnProperty('_id') && collection._id != collection?.loanId) {
                    collection.modifiedDateTime = new Date();
                    const existCollection = {...assignNullValues(collection)};
                    delete existCollection.mcbuHistory;

                    await fixCashCollectionReference(existCollection);
                    existCC.push(existCollection);
                } else {
                    collection.insertedDateTime = new Date();
                    const newCollection = {...assignNullValues(collection)};
                    delete newCollection.mcbuHistory;

                    await fixCashCollectionReference(collection);
                    newCC.push(collection);
                }

                if (collection.status !== "tomorrow" && collection.status !== "pending" && !collection.draft) {
                    await updateLoan(user_id, mutationQl, collection, currentDate)
                    await updateClient(user_id, mutationQl, collection);
                }

                // A resubmitted (non-draft) reverted row resolves the revert. updateLoan never writes loans.reverted
                // and is skipped for pending/advance rows, so clear it here.
                if (collection.fromReverted && !collection.draft && collection.loanId) {
                    mutationQl.push(updateQl(LOAN_TYPE('update_loans_reverted_' + mutationQl.length), {
                        set: { reverted: false },
                        where: { _id: { _eq: collection.loanId } }
                    }));
                }

                if (collection.status == 'tomorrow' && collection.mcbuWithdrawal > 0 && !collection.hasMcbuWithdrawal) {
                    await updateLoanMcbuWithdrawal(user_id, mutationQl, collection)
                }
            }
        });

        await Promise.all(promiseData);

        if (newCC.length > 0) {
            await saveCollection(mutationQl, newCC, currentDate);
        }

        if (existCC.length > 0) {
            await updateCollection(mutationQl, existCC);
        }

        if (overallTotalNetCollection > 0) {
            await updateDenomination(mutationQl, data.collection[0]?.groupId, currentDate, overallTotalNetCollection);
        }

        // save all changes in one request
        await graph.mutation(
            ... mutationQl
        );

        const reverted = data.collection.filter(c => c.fromReverted && !c.advance);
        if (reverted.length == 0) {
            const pendingLoans = data.collection.filter(c => (c.status === 'pending' || c.status === 'closed') && c.advance == true);
            if (pendingLoans.length > 0) {
                await savePendingLoans(user_id, pendingLoans);
            }
        }
    }

    response = {success: true};

    res.status(statusCode)
        .setHeader('Content-Type', 'application/json')
        .end(JSON.stringify(response));
}

async function fixCashCollectionReference(cashCollection) {
    // fix cashCollection loId and use the groupId cashCollection
    if(!cashCollection.groupId) {
        throw { message: 'No group id for cashCollection loanId = ' + cashCollection.loanId };
    }

    const [group] = await findGroups({ _id: { _eq: cashCollection.groupId }});

    if(!group) {
        throw { message: 'No group found = ' + cashCollection.loanId };
    }

    // set the cashCollection loId from group loanOfficerId
    if(group.loanOfficerId) {
        cashCollection.loId = group.loanOfficerId;
    }
    return cashCollection;
}

function cleanUpCollection(c) {
    const fields = CASH_COLLECTIONS_FIELDS.split('\n').map(f => f.trim()).filter(f => !!f);

    const allow_fields = Object.keys(c).filter(c => fields.includes(c));

    // console.log(allow_fields);
    const cc = allow_fields.reduce((g, f) => ({
        ... g,
        [f]: c[f],
    }), {});


    // console.log(cc);

    return ({
        ... cc,
        loanTerms: `${c.loanTerms}`,
        coMaker: c.coMaker === '-' ? null : `${c.coMaker}`,
        noOfPayments: c.noOfPayments === '-' ? 0 : +c.noOfPayments,
    });
}

async function saveCollection(mutationQL, collections, currentDate) {
    const objects = collections.map(c => ({
        ... cleanUpCollection(c),
        _id: generateUUID(),
        dateAdded: currentDate,
    }))

    mutationQL.push(
        insertQl(COLLECTION_TYPE('collections_' + (mutationQL.length + 1)),{
                objects: objects
            }
        )
    )
}

async function updateCollection(mutationQL, collections) {

    collections.map(c => {
        const collectionId = c._id;
        delete c._id;
        if (c?.origin === 'pre-save') {
            delete c.origin;
        }

        mutationQL.push(
            updateQl(COLLECTION_TYPE('collections_' + (mutationQL.length + 1)), {
                set: {
                    ... cleanUpCollection(c),
                    origin: null,
                    reverted: null,
                },
                where: { _id: { _eq: collectionId } }
            })
        );
    });
}

async function updateLoan(user_id, mutationQL, collection, currentDate) {
    let loan = await graph.query(queryQl(LOAN_TYPE('loans'), { where: { _id: { _eq: collection.loanId } } })).then(res => res.data.loans);
    logger.debug({user_id, page: `Saving Cash Collection - Updating Loan: ${collection.loanId}`});
    if (loan.length > 0) {
        loan = loan[0];
        delete loan.groupStatus;
        loan.loanBalance = collection.loanBalance;
        loan.modifiedDateTime = new Date();

        if (collection?.revertedDate) {
            loan.revertedDateTime = collection.revertedDate;
        }

        if (collection.remarks && collection.remarks.value === 'matured-past due') {
            loan.activeLoan = 0;
            loan.maturedPD = true;
            loan.maturedPDDate = currentDate;
        }

        loan.amountRelease = collection.amountRelease;
        loan.noOfPayments = collection.noOfPayments !== '-' ? collection.noOfPayments : 0;
        loan.status = collection.status;
        loan.pastDue = collection.pastDue;
        loan.advanceDays = collection?.advanceDays ? collection.advanceDays : 0;

        loan.mcbuTarget = collection.mcbuTarget;
        loan.mcbu = collection.mcbu < 0 ? 0 : collection.mcbu;
        if (!loan.mcbuCollection || loan.mcbuCollection < 0) {
            loan.mcbuCollection = 0;
        }
        loan.mcbuCollection = loan.mcbuCollection ? loan.mcbuCollection + parseFloat(collection.mcbuCol) : parseFloat(collection.mcbuCol);

        if (!collection?.hasMcbuWithdrawal) {
            if (loan.occurence == 'daily' && collection.remarks) {
                if (collection.remarks.value == 'reloaner-wd') {
                    loan.mcbuWithdrawal = collection.mcbuWithdrawal;
                } else if (collection.remarks.value == 'reloaner-cont') {
                    loan.mcbuWithdrawal = 0;
                }
            } else {
                loan.mcbuWithdrawal = loan.mcbuWithdrawal ? loan.mcbuWithdrawal + parseFloat(collection.mcbuWithdrawal) : collection.mcbuWithdrawal ? parseFloat(collection.mcbuWithdrawal) : 0;
            }

            if (collection.mcbuWithdrawalFlag) {
                loan.mcbuWithdrawal = collection.mcbuWithdrawal;
            }
        }

        loan.csf = safeNumber(collection.csf);
        loan.csfCollection = safeNumber(loan.csfCollection) + safeNumber(collection.csfCollection);
        loan.csfWithdrawal = safeNumber(loan.csfWithdrawal) + safeNumber(collection.csfWithdrawal);
        loan.csfReturnAmt = safeNumber(loan.csfReturnAmt) + safeNumber(collection.csfReturnAmt);
        loan.csfIn = safeNumber(loan.csfIn) + safeNumber(collection.csfIn);

        // if (collection?.mcbuDailyWithdrawal > 0) {
        //     if (loan.hasOwnProperty('mcbuDailyWithdrawal')) {
        //         loan.mcbuDailyWithdrawal += collection.mcbuDailyWithdrawal;
        //     } else {
        //         loan.mcbuDailyWithdrawal = collection.mcbuDailyWithdrawal;
        //     }
        // }

        if (collection.hasOwnProperty('mcbuInterest')) {
            loan.mcbuInterest = loan.mcbuInterest ? loan.mcbuInterest + collection.mcbuInterest : collection.mcbuInterest !== '-' ? collection.mcbuInterest : 0;
        }

        if (collection.remarks && collection.remarks.value === "past due") {
            loan.noPastDue = loan.noPastDue ? loan.noPastDue + 1 : 1;
        } else {
            loan.noPastDue = loan.noPastDue ? loan.noPastDue : 0;
        }

        if (collection.mcbuInterest > 0) {
            loan.mcbuInterest = collection.mcbuInterest;
        }

        if (collection.mcbuReturnAmt > 0) {
            loan.mcbuReturnAmt = collection.mcbuReturnAmt;
        } else {
            loan.mcbuReturnAmt = 0;
        }

        delete loan.groupCashCollections;
        delete loan.loanOfficer;
        delete loan.loanReleaseStr;
        delete loan.reverted;

        if (collection.mispayment) {
            loan.mispayment = loan.mispayment + 1;
        }

        if (collection.hasOwnProperty('maturedPastDue')) {
            loan.maturedPastDue = collection.maturedPastDue;
            loan.mispayment = 0;
        }

        loan.history = collection.history;

        if (collection.loanBalance <= 0 || collection?.remarks?.value == 'offset-matured-pd') {
            loan.status = collection.status;
            if (collection.status === 'tomorrow') {
                loan.status = 'active';
            }

            loan.activeLoan = 0;
            if (!loan.fullPaymentDate) {
                loan.fullPaymentDate = collection.fullPaymentDate;
            }

            loan.amountRelease = 0;
            // pastDue is always cleared (incl. Offset - Matured PD); only the past-due counter is kept for that remark
            loan.pastDue = 0;
            if (collection?.remarks?.value !== 'offset-matured-pd') {
                loan.noPastDue = 0;
            }

            if (collection.status == 'closed') {
                loan.loanCycle = 0;
                loan.remarks = collection.closeRemarks;
                loan.status = 'closed';
                loan.closedDate = currentDate;
                loan.dateModified = currentDate;
            }
        }

        loan.lastUpdated = currentDate;
        logger.debug({user_id, page: `Saving Cash Collection - Updating Loan`, data: loan});
        const loanId = loan._id;
        delete loan._id;

        mutationQL.push(
            updateQl(LOAN_TYPE('loans_' + (mutationQL.length + 1)), {
                set: {
                    ... assignNullValues(loan)
                },
                where: {
                    _id: { _eq: loanId }
                }
            })
        )

        return { success: true }
    }
}

async function updateLoanMcbuWithdrawal(user_id, mutationQL, collection) {
    let loan = await graph.query(queryQl(LOAN_TYPE('loans'), { where: { _id: { _eq: collection.loanId } } })).then(res => res.data.loans);
    logger.debug({user_id, page: `Saving Cash Collection - Updating Loan Due to Withdrawal: ${collection.loanId}`});
    if (loan.length > 0) {
        loan = loan[0];
        delete loan.groupStatus;

        delete loan.groupCashCollections;
        delete loan.loanOfficer;
        delete loan.loanReleaseStr;
        delete loan.reverted;

        loan.mcbu = collection.mcbu;
        loan.mcbuWithdrawal = collection.mcbuWithdrawal;

        logger.debug({user_id, page: `Saving Cash Collection - Updating Loan Due to Withdrawal`, data: loan});
        const loanId = loan._id;
        delete loan._id;

        mutationQL.push(
            updateQl(LOAN_TYPE('loans_' + (mutationQL.length + 1)), {
                set: {
                    ... assignNullValues(loan)
                },
                where: {
                    _id: { _eq: loanId }
                }
            })
        )

        return { success: true }
    }
}

async function updateClient(user_id, mutationQl, loan) {

    let client = await graph.query(queryQl(CLIENT_TYPE('client'), { where: { _id: { _eq: loan.clientId } } })).then(res => res.data.client);
    if (client.length > 0) {
        client = client[0];

        client.status = loan.clientStatus;

        if (client.status === 'offset') {
            client.oldLoId = client.loId;
            client.oldGroupId = client.groupId;
            client.groupId = null;
            client.loId = null;
        }

        // let mcbuHistory = [];
        // const currentMonth = moment(currentDate).month() + 1;
        // const currentYear = moment(currentDate).year();
        // if (client.hasOwnProperty('mcbuHistory')) {
        //     mcbuHistory = [...client.mcbuHistory];
        //     const yearIndex = mcbuHistory.findIndex(h => h.year === currentYear);
        //     if (yearIndex > -1) {
        //         let mcbuMonths = mcbuHistory[yearIndex].mcbuMonths;
        //         const monthIndex = mcbuMonths.findIndex(m => m.month === currentMonth);
        //         if (monthIndex > -1) {
        //             let mcbuMonth = {...mcbuMonths[monthIndex]};
        //             mcbuMonth.mcbu = loan.mcbu;
        //             mcbuMonths[monthIndex] = mcbuMonth;
        //         } else {
        //             mcbuMonths.push({ month: currentMonth, mcbu: loan.mcbu });
        //         }

        //         mcbuHistory[yearIndex] = mcbuMonths;
        //     } else {
        //         mcbuHistory.push({ year: currentYear, mcbuMonths: [ {month: currentMonth, mcbu: loan.mcbu} ] });
        //     }
        // } else {
        //     mcbuHistory.push({ year: currentYear, mcbuMonths: [ {month: currentMonth, mcbu: loan.mcbu} ] });
        // }

        // client.mcbuHistory = mcbuHistory;

        if ((loan.remarks && loan.remarks.value?.startsWith('delinquent') && loan.delinquent)) {
            client.delinquent = true;
        }


        mutationQl.push(
            updateQl(CLIENT_TYPE('clients_' + (mutationQl.length + 1)), {
                set: {
                    ... assignNullValues(client, 'client')
                },
                where: {
                    _id: { _eq: loan.clientId }
                }
            })
        )

        if (loan.remarks && loan.remarks.value?.startsWith('offset')) {
            // await updateLoanClose(mutationQl, loan, currentDate);
            await updateGroup(user_id, mutationQl, loan);
        }
    }
}

async function updateLoanClose(user_id, mutationQl, loanData, currentDate) {
    let loan = await graph.query(
        queryQl(LOAN_TYPE('loans'), { where: { _id: { _eq: loanData.loanId } } })
    ).then(res => res.data.loans);
    logger.debug({user_id, page: `Saving Cash Collection - Updating Loan Close`, loanSize: loan.length});
    if (loan.length > 0) {
        loan = loan[0];

        loan.loanCycle = 0;
        loan.remarks = loanData.closeRemarks;
        loan.status = 'closed';
        loan.closedDate = currentDate;
        loan.dateModified = currentDate;
        loan.fullPaymentDate = currentDate;

        delete loan._id;
        logger.debug({page: `Saving Cash Collection - Updating Loan Close`, data: loan});

        mutationQl.push(
            updateQl(LOAN_TYPE('loans_' + (mutationQl.length + 1)), {
                set: assignNullValues(loan),
                where: {
                    _id: { _eq: loanData.loanId }
                }
            })
        );
    }
}

async function updateGroup(user_id, mutationQl, loan) {
    let group = await graph.query(
        queryQl(GROUP_TYPE('groups'), {where: { _id: { _eq: loan.groupId } }})
    ).then(res => res.data.groups);

    if (group.length > 0) {
        group = group[0];

        if (group.status === 'full') {
            group.status = 'available';
        }

        const slotNo = parseInt(loan.slotNo)
        if (!group.availableSlots.includes(slotNo)) {
            group.availableSlots.push(slotNo);
            group.availableSlots.sort((a, b) => { return a - b; });
            group.noOfClients = group.noOfClients - 1;
        } else {
            const index = group.availableSlots.indexOf(slotNo);
            if (index > -1) {
                group.availableSlots.splice(index, slotNo);
                group.availableSlots.sort((a, b) => { return a - b; });
                group.noOfClients = group.noOfClients + 1;
            }
        }

        // group.submitted = true;

        delete group._id;

        mutationQl.push(
            updateQl(GROUP_TYPE('groups_' + (mutationQl.length + 1)), {
                set: {
                    ... group
                },
                where: {
                    _id: { _eq: loan.groupId }
                }
            })
        );
    }
}

async function updateDenomination(mutationQl, groupId, currentDate, overallTotalNetCollection) {
    let denomination = await graph.query(
        queryQl(DENOMINATION_TYPE('denomination'), {where: { group_id: { _eq: groupId }, date_added: { _eq: currentDate } }})
    ).then(res => res.data.denomination);

    if (denomination.length > 0) {
        denomination = denomination[0];
        const history = denomination.history ? [...denomination.history] : [];
        if (history.length > 0) {
            let needsUpdate = false;
            const latestHistory = history[history.length -1];
            const denominationId = denomination._id;
            delete denomination._id;
            if (latestHistory.total_net_collection !== overallTotalNetCollection && overallTotalNetCollection > 0) {

                denomination.bcc_vs_remittances = overallTotalNetCollection;
                denomination.synced = false;

                needsUpdate = true;
            } else {
                denomination.bcc_vs_remittances = overallTotalNetCollection;
                denomination.synced = true;

                needsUpdate = true;
            }

            if (needsUpdate) {
                mutationQl.push(
                    updateQl(DENOMINATION_TYPE('denomination_' + (mutationQl.length + 1)), {
                        set: {
                            ... denomination
                        },
                        where: {
                            _id: { _eq: denominationId }
                        }
                    })
                );
            }
        }
    }
}

const assignNullValues = (obj, origin) => {
    let cc = { ...obj };

    if (origin == 'client') {
        cc.delinquent = cc.delinquent ? cc.delinquent : false;
        cc.duplicate = cc.duplicate ? cc.duplicate : false;

        return cc;
    }

    cc.reverted = cc.reverted ? cc.reverted : false;
    cc.revertedTransfer = cc.revertedTransfer ? cc.revertedTransfer : false;
    cc.ldfApproved = cc.ldfApproved ? cc.ldfApproved : false;
    cc.maturedPD = cc.maturedPD ? cc.maturedPD : false;
    cc.transfer = cc.transfer ? cc.transfer : false;
    cc.transferred = cc.transferred ? cc.transferred : false;
    cc.advance = cc.advance ? cc.advance : false;
    cc.transferredReleased = cc.transferredReleased ? cc.transferredReleased : false;
    cc.advanceTransaction =  cc.advanceTransaction ? cc.advanceTransaction : false;

    return cc;
}