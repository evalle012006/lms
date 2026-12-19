import { lockMessageForBody } from '@/lib/support-lock';
import { withRequestReceipt } from '@/services/request-receipt-service';
import { apiHandler } from "@/services/api-handler";
import logger from "@/logger";
import { logAudit } from "@/lib/audit";
import {
  createGraphType,
  insertQl,
  queryQl,
  updateQl,
} from "@/lib/graph/graph.util";
import {
  CASH_COLLECTIONS_FIELDS,
  CLIENT_FIELDS,
  GROUP_FIELDS,
  LOAN_FIELDS,
} from "@/lib/graph.fields";
import { GraphProvider } from "@/lib/graph/graph.provider";
import {
  filterGraphFields,
  findCashCollections,
  findClients,
  findLoans,
} from "@/lib/graph.functions";
import { generateUUID } from "@/lib/utils";
import moment from "moment";
import { getCurrentDate, getCurrentDateV2, getEndDate } from "@/lib/date-utils";
import { isNotificationEnabled, notifyLoanCreated } from '@/lib/notification-service';
import { findUserById, findBranches } from '@/lib/graph.functions';
import { sendLoanReleasedSMS } from '@/lib/sms-service';
import { getWeeklyMcbuTargetConfig } from "@/lib/mcbu-withdrawal-utils";
import { resolveWeeklyMcbuMinimum } from "@/lib/mcbu-target-utils";
import { notifyMobileAppEligibility } from "@/services/mobile-eligibility-notifier";
import { applyLoanAssignmentToClient } from "@/lib/client-assignment";
import { guardApproval } from "@/lib/api/loanWriteGuard";
import { R } from '@/lib/api/role-rules';

const loanType = createGraphType("loans", LOAN_FIELDS);
const groupType = createGraphType("groups", GROUP_FIELDS);
const clientType = createGraphType("client", CLIENT_FIELDS);
const cashCollectionType = createGraphType("cashCollections", CASH_COLLECTIONS_FIELDS);
const graph = new GraphProvider();

export default apiHandler({
  post: withRequestReceipt('loans/approve-by-batch', processData),
}, { roles: R.BM_SUP });

/**
 * Create notification for loan approval
 * @param {Object} loan - Loan data
 * @param {string} loanId - Loan ID
 * @param {string} user_id - User ID who approved the loan
 */
async function createLoanApprovalNotification(loan, loanId, user_id) {
    try {
        const user = await findUserById(user_id);
        const branches = await findBranches({ _id: { _eq: loan.branchId } });
        const branch = branches?.[0];

        if (branch) {
            const isReloan = loan.loanCycle > 1;
            
            await notifyLoanCreated({
                clientName: loan.fullName,
                clientId: loan.clientId,
                loanId: loanId,
                amount: loan.principalLoan || loan.amountRelease,
                groupId: loan.groupId,
                groupName: loan.groupName,
                branchId: loan.branchId,
                areaId: branch.areaId,
                regionId: branch.regionId,
                divisionId: branch.divisionId,
                loId: loan.loId,
                createdBy: user?._id || user_id,
                createdByName: user ? `${user.firstName} ${user.lastName}` : 'System',
                isReloan: isReloan,
                loanCycle: loan.loanCycle
            });

            logger.debug({
                page: 'Loan Approval',
                message: `Notification created for ${isReloan ? 'reloan' : 'new loan'}`,
                loanId: loanId,
                clientId: loan.clientId
            });
        }
    } catch (error) {
        logger.error({
            page: 'Loan Approval',
            message: 'Failed to create loan notification',
            error: error.message,
            loanId: loanId
        });
    }
}

async function processData(req, res) {
    { const __lockMsg = await lockMessageForBody(req.body, req?.auth?.sub); if (__lockMsg) return res.status(200).json({ success: false, error: true, message: __lockMsg }); }
  const mutationList = [];
  const addToMutationList = addToList => mutationList.push(addToList(`bulk_update_${mutationList.length}`));

  let response = {};
  const errorMsg = [];

  let { loanData, origin, skippedClientIds = [] } = req.body;

  const guard = await guardApproval(req, { loanData, origin, skippedClientIds });
  if (guard.deny) {
    return res.send(guard.response);
  }
  ({ loanData, skippedClientIds } = guard);

  const skippedDetails = [];

  if (origin === "ldf") {
    const promise = await new Promise(async (resolve) => {
      const response = await Promise.all(
        loanData.map(async (loan) => {
          const loanId = loan._id;
          const currentDate = loan.currentDate || moment(getCurrentDateV2()).format("YYYY-MM-DD");
          logger.debug({ page: `LDF Approved Loan: ${loanId}` });
          delete loan._id;
          delete loan.loanOfficer;
          delete loan.groupCashCollections;
          delete loan.loanReleaseStr;
          delete loan.allowApproved;
          delete loan.currentDate;
          delete loan.groupStatus;
          delete loan.pendings;
          delete loan.origin;
          delete loan.hasActiveLoan;

          const active = await findLoans({
            clientId: { _eq: loan.clientId },
            status: { _in: ["active", "completed"] },
          });

          if (active.length > 0) {
              const error = `Client ${active[0].fullName} with slot ${active[0].slotNo} of group ${active[0].groupName}, still have active loan.`;
              errorMsg.push(error);
          } else {
              loan.ldfApproved     = true;
              loan.ldfApprovedDate = currentDate;
              await updateLoan(loanId, loan, addToMutationList);

              sendLoanReleasedSMS({
                  contactNumber: loan.contactNumber || loan.client?.contactNumber,
                  firstName:     loan.fullName?.split(',')[1]?.trim() || loan.client?.firstName || 'Client',
                  amountRelease: loan.amountRelease,
                  loanCycle:     loan.loanCycle,
                  branchName:    loan.branchName || 'our branch',
              }).catch(e => console.error('[LDF] SMS error:', e.message));
          }
        })
      );

      resolve(response);
    });

    if (promise) {
      if(mutationList.length && errorMsg.length == 0) {
        await graph.mutation(... mutationList);
      }

      response = {
        success: true,
        withError: errorMsg.length > 0,
        errorMsg: errorMsg,
      };
    }
  } else {
    const isNotificationEnabledFlag = await isNotificationEnabled();
    const mcbuTargetConfig = await getWeeklyMcbuTargetConfig();
    const result = await Promise.all(
      loanData.map(async (l) => {
        let loan = { ...l };

        const active = await findLoans({
          clientId: { _eq: loan.clientId },
          status: { _in: ["active", "completed"] },
        });
        if (active.length > 0) {
          const error = `Client ${active[0].fullName} with slot ${active[0].slotNo} of group ${active[0].groupName}, still have active loan.`;
          errorMsg.push(error);
        } else {
          const loanId = loan._id;
          const currentDate = moment(getCurrentDate()).format("YYYY-MM-DD");
          logger.debug({ page: `Approving Loan: ${loanId}`, data: loan });
          delete loan._id;
          delete loan.loanOfficer;
          delete loan.groupCashCollections;
          delete loan.loanReleaseStr;
          delete loan.allowApproved;
          delete loan.currentDate;
          delete loan.groupStatus;
          delete loan.pendings;
          delete loan.origin;
          delete loan.hasActiveLoan;
          delete loan.hasTdaLoan;
          delete loan.transactionClosed;
          delete loan.selected;
          delete loan.profile;
          delete loan.clientName;
          delete loan.branch;
          delete loan.client;
          delete loan.loanOfficer;
          delete loan.group;
          delete loan.selected;
          delete loan.profile;
          delete loan.principalLoanStr;
          delete loan.mcbuStr;
          delete loan.activeLoanStr;
          delete loan.loanBalanceStr;
          delete loan.loanReleaseStr;
          delete loan.allowApproved;
          delete loan.hasActiveLoan;
          delete loan.hasTdaLoan;
          delete loan.transactionClosed;

          let groupData = await checkGroupStatus(loan.groupId);
          if (groupData.length > 0) {
            groupData = groupData[0];

            if (loan.status === "active") {
              await updateClient(loan, addToMutationList);

              if (loan.coMaker) {
                if (typeof loan.coMaker === "string") {
                  loan.coMakerId = loan.coMaker;
                  const coMakerResp = await getCoMakerInfo(
                    loan.coMaker,
                    loan.groupId
                  );
                  if (coMakerResp.success) {
                    loan.coMaker = coMakerResp.client;
                  }
                } else if (typeof loan.coMaker === "number") {
                  const coMakerResp = await getCoMakerInfo(
                    loan.coMaker,
                    loan.groupId
                  );
                  if (coMakerResp.success) {
                    loan.coMakerId = coMakerResp.client;
                  }
                }
              }
            }

            if (loan.status === "active") {
              logger.debug({
                page: `Loan: ${loan._id}`,
                message: "Updating loan data.",
                status: loan.status,
              });

              loan.dateAdded = currentDate;
              loan.dateGranted = currentDate
              loan.startDate = moment(currentDate).add(1, 'days').format('YYYY-MM-DD');
              loan.loanTerms = loan.loanTerms ? loan.loanTerms : groupData.occurence == 'daily' ? 60 : 24;
              loan.endDate = getEndDate(currentDate, loan.loanTerms);

              await updateLoan(loanId, { ... loan }, addToMutationList);

              loan._id = loanId;

              // FIX: skip-tracking moved here — this is the branch actually
              // used by DisbursementPhotoModal (origin: 'application')
              if (skippedClientIds.includes(loan.clientId)) {
                  logger.debug({
                      page: 'Disbursement — Face Verification Skipped',
                      message: 'Client face verification skipped: legacy client, no promoted temporaryLoanApplications record.',
                      loanId: loanId,
                      clientId: loan.clientId,
                      approvedBy: req?.auth?.sub,
                  });
                  skippedDetails.push({
                      loanId: loanId,
                      clientId: loan.clientId,
                      clientName: loan.fullName || null,
                  });
              }

              await saveCashCollection(loan, groupData, currentDate, mcbuTargetConfig, addToMutationList);
              if (isNotificationEnabledFlag) {
                await createLoanApprovalNotification(loan, loanId, req?.auth?.sub);
              }
            } else if (loan.status === "pending" && loan.preApproved) {
              logger.debug({
                page: `Loan: ${loan._id}`,
                message: "Updating loan data pre approval.",
                status: loan.status,
              });

              await updateLoan(loanId, { ... loan }, addToMutationList);
            }
          }
        }
      })
    );

    if(mutationList.length && errorMsg.length == 0) {
      await graph.mutation(... mutationList);
    }

    if (result) {
      response = {
        success: true,
        withError: errorMsg.length > 0,
        errorMsg: errorMsg,
        skippedFaceVerification: skippedDetails, // ← now returned on the branch actually used
      };
    }
  }

  try {
    const ids = (Array.isArray(loanData) ? loanData : []).map(l => l?._id).filter(Boolean);
    logAudit(req, {
      action: origin === 'ldf' ? 'LOAN_LDF_APPROVED' : 'LOAN_FINAL_APPROVED',
      category: 'LOAN',
      severity: response?.withError ? 'WARNING' : 'INFO',
      entityType: 'loan',
      entityId: ids.length === 1 ? ids[0] : null,
      description: `${origin === 'ldf' ? 'LDF approval' : 'Final approval'} of ${ids.length} loan(s)`,
      metadata: { origin, loanIds: ids.slice(0, 200), count: ids.length, errorMsg: response?.errorMsg, skippedClientIds },
      success: !!response?.success && !response?.withError,
      failReason: response?.withError ? JSON.stringify(response.errorMsg).slice(0, 500) : null,
    });
  } catch (e) { /* audit must never break approval */ }

  res.send(response);
}

async function updateLoan(loanId, loan, addToMutationList) {
  addToMutationList(alias => updateQl(loanType(alias), {
    set: filterGraphFields(LOAN_FIELDS, { 
      ...loan, 
      coMaker: loan.coMaker ? loan.coMaker.toString() : null,
      ldfApprovedDate: loan.ldfApprovedDate || null,
    }),
    where: { _id: { _eq: loanId } },
  }));
}

async function checkGroupStatus(groupId) {
  return (
    (
      await graph.query(
        queryQl(groupType(), { where: { _id: { _eq: groupId } } })
      )
    ).data?.groups ?? []
  );
}

async function updateGroup(group, addToMutationList) {
  const groupId = group._id;
  delete group._id;

  addToMutationList(alias => updateQl(groupType(alias), {
    where: { _id: { _eq: groupId } },
    set: { ...group },
  }))

  return { success: true, groupResp };
}

async function updateClient(loan, addToMutationList) {
  let [client] = await findClients({ _id: { _eq: loan?.clientId ?? null } });
 
  if (!!client) {
 
    client.dateModified = moment(getCurrentDate()).format('YYYY-MM-DD');
 
    // ADDITION 1: capture status BEFORE it gets overwritten below, so we can
    // tell "just became active" apart from "was already active" — the SMS
    // should fire once, not on every subsequent loan approval for the same client.
    const wasActiveBefore = client.status === 'active';
 
    // Balik clients are promoted to 'pending' (promote.js) before approval, so they arrive
    // here as 'pending' with oldGroupId/oldLoId set. Any client activated without a group/LO
    // is also assigned from the loan (see src/lib/client-assignment.js).
    applyLoanAssignmentToClient(client, loan, loan?.groupName);
 
    const clientId = client._id;
    client.status = "active";
    delete client._id;
 
    addToMutationList(alias => updateQl(clientType(alias), {
      where: { _id: { _eq: clientId } },
      set: filterGraphFields(CLIENT_FIELDS, { ...client }),
    }));
 
    // ADDITION 2: a client becoming active is now automatically eligible to
    // self-enroll in the mobile app (see request-otp.js's auto-enroll path,
    // which already requires client.status === 'active'). This just lets
    // them know — it does NOT create their client_accounts row; that still
    // only happens when they complete OTP verification themselves.
    // Fire-and-forget: this must never block or fail loan approval.
    if (!wasActiveBefore && client.contactNumber) {
      notifyMobileAppEligibility({
        clientId,
        contactNumber: client.contactNumber,
        firstName: client.firstName,
      }).catch(err => console.error('Failed to send mobile app eligibility SMS:', err));
    }
  }
 
  return { success: true, client };
}

async function getCoMakerInfo(coMaker, groupId) {
  let client;
  if (typeof coMaker === "number" || !isNaN(coMaker)) {
    const loan = await findLoans({
      groupId: { _eq: groupId },
      status: { _in: ["active", "pending"] },
      slotNo: { _eq: +coMaker },
    });

    if (loan && loan.length > 0) {
      client = loan[0].clientId;
    }
  } else if (typeof coMaker === "string") {
    const loan = await findLoans({
      clientId: { _eq: coMaker },
      status: { _in: ["active", "pending"] },
    });

    if (loan && loan.length > 0) {
      client = loan[0].slotNo;
    }
  }

  return { success: true, client };
}

async function saveCashCollection(loan, group, currentDate, mcbuTargetConfig, addToMutationList) {
  const status = loan.status === "active" ? "tomorrow" : loan.status;
  let cashCollection = await findCashCollections({
    clientId: { _eq: loan.clientId },
    groupId: { _eq: loan.groupId },
    dateAdded: { _eq: currentDate },
  });
  logger.debug({
    page: `Loan: ${loan._id}`,
    message: "Saving/Updating cashCollection data.",
    data: cashCollection,
  });
  if (cashCollection.length > 0) {
    logger.debug({ page: `Loan: ${loan._id}`, message: "Updating loan data." });
    cashCollection = cashCollection[0];
    const ccId = cashCollection._id;
    delete cashCollection._id;

    addToMutationList(alias => updateQl(cashCollectionType(alias), {
      where: { _id: { _eq: ccId } },
      set: filterGraphFields(CASH_COLLECTIONS_FIELDS, {
        ...cashCollection,
        status: status,
        loanCycle: loan.loanCycle,
        modifiedDate: currentDate,
        admissionCollection: loan.admissionCollection,
        lrfCollection: loan.lrfCollection,
        cbhbCollection: loan.cbhbCollection,
        addHospitalization: loan.addHospitalization,
        otherPassbookCollection: loan.otherPassbookCollection,
        otherPictureCollection: loan.otherPictureCollection,
        csf: loan.csf,
        loanId: loan._id, // update the cash collection to the new loan
      }),
    }));
  } else {
    // this entry is only when the approve or reject is not the same day when it applies

    const mcbu = loan.mcbu ? loan.mcbu : 0;

    let data = {
      _id: generateUUID(),
      loanId: loan._id + "",
      branchId: loan.branchId,
      groupId: loan.groupId,
      groupName: loan.groupName,
      loId: loan.loId,
      clientId: loan.clientId,
      slotNo: loan.slotNo,
      loanCycle: loan.loanCycle,
      mispayment: false,
      mispaymentStr: "No",
      collection: 0,
      excess: 0,
      total: 0,
      noOfPayments: 0,
      activeLoan: loan.activeLoan,
      targetCollection: loan.activeLoan,
      amountRelease: loan.amountRelease,
      loanBalance: loan.loanBalance,
      paymentCollection: 0,
      occurence: group.occurence,
      currentReleaseAmount: loan.amountRelease,
      fullPayment: 0,
      remarks: loan?.history?.remarks,
      mcbu: mcbu,
      mcbuCol: loan?.groupLeader ? mcbu : 0,
      mcbuWithdrawal: 0,
      mcbuReturnAmt: 0,
      admissionCollection: loan.admissionCollection,
      lrfCollection: loan.lrfCollection,
      cbhbCollection: loan.cbhbCollection,
      addHospitalization: loan.addHospitalization,
      otherPassbookCollection: loan.otherPassbookCollection,
      otherPictureCollection: loan.otherPictureCollection,
      csf: loan.csf,
      csfCollection: 0,
      csfWithdrawal: 0,
      csfReturnAmt: 0,
      status: status,
      dateAdded: currentDate,
      groupStatus: "closed",
      origin: "automation-ar-loan",
    };

    if (data.loanCycle === 1 && data.occurence === "weekly") {
      data.mcbuCol = loan.mcbu;
    }

    if (data.occurence === "weekly") {
      data.mcbuTarget = resolveWeeklyMcbuMinimum(mcbuTargetConfig, group.weeklyScheduleType);
      data.groupDay = group.day;
    }
    logger.debug({
      page: `Loan: ${loan._id}`,
      message: "Adding loan data.",
      data: data,
    });

    addToMutationList(alias => insertQl(cashCollectionType(alias), { objects: [filterGraphFields(CASH_COLLECTIONS_FIELDS, { ...data })] }));
  }
}
