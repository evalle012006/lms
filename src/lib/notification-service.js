import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, insertQl, queryQl, updateQl } from '@/lib/graph/graph.util';
import { generateUUID } from '@/lib/utils';
import { filterGraphFields } from '@/lib/graph.functions';
import moment from 'moment';
import { NOTIFICATION_FIELDS } from './graph.fields';
import { TICKET_TYPES, isTicketType } from './notification-types';

const graph = new GraphProvider();

const NOTIFICATION_TYPE = createGraphType('notifications', NOTIFICATION_FIELDS);

// Notification types enum
export const NOTIFICATION_TYPES = {
    // Client Events
    PROSPECT_CLIENT_CREATED: 'prospect_client_created',
    GROUP_LEADER_UPDATED: 'group_leader_updated',
    CLIENT_DELINQUENT_MARKED: 'client_delinquent_marked',
    
    // Loan Events
    LOAN_CREATED: 'loan_created',
    RELOAN_CREATED: 'reloan_created',
    LOAN_OFFSET: 'loan_offset',
    LOAN_APPROVED: 'loan_approved',
    LOAN_REJECTED: 'loan_rejected',
    
    // Withdrawal Events
    MCBU_WITHDRAWAL: 'mcbu_withdrawal',
    CSF_WITHDRAWAL: 'csf_withdrawal',
    MCBU_WITHDRAWAL_APPROVED: 'mcbu_withdrawal_approved',
    MCBU_WITHDRAWAL_REJECTED: 'mcbu_withdrawal_rejected',
    
    // Denomination Events
    DENOMINATION_CREATED: 'denomination_created',
    DENOMINATION_APPROVED: 'denomination_approved',
    DENOMINATION_REJECTED: 'denomination_rejected',
    
    // Transfer Events
    TRANSFER_CLIENT: 'transfer_client',
    TRANSFER_CLIENT_APPROVED: 'transfer_client_approved',
    TRANSFER_CLIENT_REJECTED: 'transfer_client_rejected',
    FUND_TRANSFER_APPROVED: 'fund_transfer_approved',
    FUND_TRANSFER_REJECTED: 'fund_transfer_rejected',
    
    // Collection Events
    CASH_COLLECTION_SAVED: 'cash_collection_saved',
    TRANSACTION_CLOSED: 'transaction_closed',
    BRANCH_TRANSACTION_APPROVED: 'branch_transaction_approved',
    SUCCESSIVE_DELINQUENT_TRANSACTION: 'successive_delinquent_transaction',
    DELINQUENT_CLIENT_AS_RELOANER: 'delinquent_client_as_reloaner',

    // Support ticket events (always on, addressed to one user: see notification-types.js)
    TICKET_CREATED: TICKET_TYPES.CREATED,
    TICKET_ASSIGNED: TICKET_TYPES.ASSIGNED,
    TICKET_STATUS: TICKET_TYPES.STATUS,
    TICKET_COMMENT: TICKET_TYPES.COMMENT,
    TICKET_DUPLICATE: TICKET_TYPES.DUPLICATE,
};

/**
 * Check if notifications are enabled in system settings
 * Uses the 'settings' table (system settings), not 'transactionSettings'
 * @returns {Promise<boolean>}
 */
export async function isNotificationEnabled() {
    try {
        const result = await graph.query(
            queryQl(
                createGraphType('settings', 'enableNotifications')('systemSettings'),
                { limit: 1 }
            )
        );

        const settings = result?.data?.systemSettings?.[0];
        // Default to true if setting doesn't exist (backward compatibility)
        if (!settings || settings.enableNotifications === undefined || settings.enableNotifications === null) {
            return false;
        }

        return settings.enableNotifications === true;
    } catch (error) {
        console.error('Error checking notification enabled status:', error);
        return false; // Default to enabled on error
    }
}

// Notification templates with title and message generators
const ticketTemplate = { title: (d) => d.title || 'Support ticket', getMessage: (d) => d.message || '' };
const NOTIFICATION_TEMPLATES = {
    [TICKET_TYPES.CREATED]: ticketTemplate,
    [TICKET_TYPES.ASSIGNED]: ticketTemplate,
    [TICKET_TYPES.STATUS]: ticketTemplate,
    [TICKET_TYPES.COMMENT]: ticketTemplate,
    [TICKET_TYPES.DUPLICATE]: ticketTemplate,
    [NOTIFICATION_TYPES.PROSPECT_CLIENT_CREATED]: {
        title: 'New Prospect Client',
        getMessage: (data) => `${data.clientName} has been added as a prospect client in ${data.groupName || 'a group'}.`
    },
    [NOTIFICATION_TYPES.LOAN_CREATED]: {
        title: 'New Loan Created',
        getMessage: (data) => `A new loan of ₱${data.amount?.toLocaleString() || 0} has been created for ${data.clientName}.`
    },
    [NOTIFICATION_TYPES.RELOAN_CREATED]: {
        title: 'Reloan Created',
        getMessage: (data) => `A reloan (cycle ${data.loanCycle}) of ₱${data.amount?.toLocaleString() || 0} has been created for ${data.clientName}.`
    },
    [NOTIFICATION_TYPES.LOAN_OFFSET]: {
        title: 'Loan Offset',
        getMessage: (data) => `${data.clientName}'s loan has been offset. Previous balance: ₱${data.previousBalance?.toLocaleString() || 0}.`
    },
    [NOTIFICATION_TYPES.LOAN_APPROVED]: {
        title: 'Loan Approved',
        getMessage: (data) => `${data.clientName}'s loan application of ₱${data.amount?.toLocaleString() || 0} has been approved.`
    },
    [NOTIFICATION_TYPES.LOAN_REJECTED]: {
        title: 'Loan Rejected',
        getMessage: (data) => `${data.clientName}'s loan application has been rejected. Reason: ${data.rejectReason || 'Not specified'}.`
    },
    [NOTIFICATION_TYPES.MCBU_WITHDRAWAL]: {
        title: 'MCBU Withdrawal Request',
        getMessage: (data) => `${data.clientName} has requested an MCBU withdrawal of ₱${data.amount?.toLocaleString() || 0}.`
    },
    [NOTIFICATION_TYPES.CSF_WITHDRAWAL]: {
        title: 'CSF Withdrawal Request',
        getMessage: (data) => `${data.clientName} has requested a CSF withdrawal of ₱${data.amount?.toLocaleString() || 0}.`
    },
    [NOTIFICATION_TYPES.MCBU_WITHDRAWAL_APPROVED]: {
        title: 'Withdrawal Approved',
        getMessage: (data) => `${data.clientName}'s ${data.isCsf ? 'CSF' : 'MCBU'} withdrawal of ₱${data.amount?.toLocaleString() || 0} has been approved.`
    },
    [NOTIFICATION_TYPES.MCBU_WITHDRAWAL_REJECTED]: {
        title: 'Withdrawal Rejected',
        getMessage: (data) => `${data.clientName}'s ${data.isCsf ? 'CSF' : 'MCBU'} withdrawal has been rejected. Reason: ${data.rejectReason || 'Not specified'}.`
    },
    [NOTIFICATION_TYPES.GROUP_LEADER_UPDATED]: {
        title: 'Group Leader Updated',
        getMessage: (data) => `${data.clientName} has been ${data.isGroupLeader ? 'assigned as' : 'removed from'} group leader of ${data.groupName || 'a group'}.`
    },
    [NOTIFICATION_TYPES.CLIENT_DELINQUENT_MARKED]: {
        title: 'Client Delinquent Status',
        getMessage: (data) => `${data.clientName} has been ${data.isDelinquent ? 'marked as' : 'unmarked from'} delinquent status.`
    },
    [NOTIFICATION_TYPES.DENOMINATION_CREATED]: {
        title: 'Denomination Submitted',
        getMessage: (data) => `Denomination for ${data.groupName || 'group'} has been submitted with total collection ₱${data.totalCollection?.toLocaleString() || 0}.`
    },
    [NOTIFICATION_TYPES.DENOMINATION_APPROVED]: {
        title: 'Denomination Approved',
        getMessage: (data) => `Denomination for ${data.groupName || 'group'} has been approved.`
    },
    [NOTIFICATION_TYPES.DENOMINATION_REJECTED]: {
        title: 'Denomination Rejected',
        getMessage: (data) => `Denomination for ${data.groupName || 'group'} has been rejected. Reason: ${data.rejectReason || 'Not specified'}.`
    },
    [NOTIFICATION_TYPES.TRANSFER_CLIENT]: {
        title: 'Client Transfer Request',
        getMessage: (data) => `${data.clientName} transfer request from ${data.sourceGroup || 'source'} to ${data.targetGroup || 'target'} has been submitted.`
    },
    [NOTIFICATION_TYPES.TRANSFER_CLIENT_APPROVED]: {
        title: 'Client Transfer Approved',
        getMessage: (data) => `${data.clientName}'s transfer to ${data.targetGroup || 'new group'} has been approved.`
    },
    [NOTIFICATION_TYPES.TRANSFER_CLIENT_REJECTED]: {
        title: 'Client Transfer Rejected',
        getMessage: (data) => `${data.clientName}'s transfer request has been rejected. Reason: ${data.rejectReason || 'Not specified'}.`
    },
    [NOTIFICATION_TYPES.FUND_TRANSFER_APPROVED]: {
        title: 'Fund Transfer Approved',
        getMessage: (data) => `Fund transfer of ₱${data.amount?.toLocaleString() || 0} from ${data.giverBranch || 'giver'} to ${data.receiverBranch || 'receiver'} has been approved.`
    },
    [NOTIFICATION_TYPES.FUND_TRANSFER_REJECTED]: {
        title: 'Fund Transfer Rejected',
        getMessage: (data) => `Fund transfer request has been rejected. Reason: ${data.rejectReason || 'Not specified'}.`
    },
    [NOTIFICATION_TYPES.CASH_COLLECTION_SAVED]: {
        title: 'Cash Collection Saved',
        getMessage: (data) => `Cash collection for ${data.groupName || 'group'} has been saved with total ₱${data.totalCollection?.toLocaleString() || 0}.`
    },
    [NOTIFICATION_TYPES.TRANSACTION_CLOSED]: {
        title: 'Transaction Closed',
        getMessage: (data) => `Transactions for ${data.loName || 'Loan Officer'} have been closed for ${data.date || 'today'}.`
    },
    [NOTIFICATION_TYPES.BRANCH_TRANSACTION_APPROVED]: {
        title: 'Branch Transaction Approved',
        getMessage: (data) => `All branch transactions for ${data.branchName || 'branch'} have been approved for ${data.date || 'today'}.`
    },
    [NOTIFICATION_TYPES.SUCCESSIVE_DELINQUENT_TRANSACTION]: {
        title: '⚠️ Successive Delinquent Transaction',
        getMessage: (data) =>
            `${data.clientName} has been marked delinquent ${data.mispaymentCount} time(s). ` +
            `Transacted by ${data.loName || 'Loan Officer'} — Branch: ${data.branchName || ''}, ` +
            `Group: ${data.groupName || ''}.`
    },
    [NOTIFICATION_TYPES.DELINQUENT_CLIENT_AS_RELOANER]: {
        title: '🚨 Delinquent Client Processed as Reloaner',
        getMessage: (data) =>
            `${data.clientName} is flagged delinquent but was processed as a reloaner by ` +
            `${data.loName || 'Loan Officer'} — Branch: ${data.branchName || ''}, Group: ${data.groupName || ''}.`
    },
};

// Compliance alert types that always fire regardless of notification settings
const COMPLIANCE_ALERT_TYPES = new Set([
    NOTIFICATION_TYPES.SUCCESSIVE_DELINQUENT_TRANSACTION,
    NOTIFICATION_TYPES.DELINQUENT_CLIENT_AS_RELOANER,
]);

/**
 * Create a notification
 * @param {Object} params - Notification parameters
 * @returns {Promise<Object>} Created notification
 */
export async function createNotification({
    type,
    data = {},
    divisionId,
    regionId,
    areaId,
    branchId,
    loId,
    clientId,
    loanId,
    groupId,
    createdBy,
    createdByName,
    recipientId
}) {
    try {
        // Compliance alerts and support-ticket updates always fire — skip the settings check
        if (!COMPLIANCE_ALERT_TYPES.has(type) && !isTicketType(type)) {
            const enabled = await isNotificationEnabled();
            if (!enabled) {
                console.log('Notifications disabled in system settings, skipping:', type);
                return null;
            }
        }
        console.log('Creating notification of type:', type);
        const template = NOTIFICATION_TEMPLATES[type];
        if (!template) {
            console.error(`Unknown notification type: ${type}`);
            return null;
        }

        const currentDateTime = moment().format('YYYY-MM-DD HH:mm:ss');

        const notificationData = {
            _id: generateUUID(),
            type,
            title: typeof template.title === 'function' ? template.title(data) : template.title,
            message: template.getMessage(data),
            data: data,
            division_id: divisionId || null,
            region_id: regionId || null,
            area_id: areaId || null,
            branch_id: branchId || null,
            lo_id: loId || null,
            client_id: clientId || null,
            loan_id: loanId || null,
            group_id: groupId || null,
            created_by: createdBy || null,
            created_by_name: createdByName || null,
            recipient_id: recipientId || null,
            read_by: [],
            is_read: false,
            date_added: currentDateTime,
            date_modified: currentDateTime
        };

        const result = await graph.mutation(
            insertQl(NOTIFICATION_TYPE('notification'), {
                objects: [filterGraphFields(NOTIFICATION_FIELDS, notificationData)]
            })
        );

        if (result.errors && result.errors.length > 0) {
            console.error('Error creating notification:', result.errors);
            return null;
        }

        return result.data?.notification?.returning?.[0];
    } catch (error) {
        console.error('Failed to create notification:', error.message);
        return null;
    }
}

// ============================================
// HELPER FUNCTIONS FOR SPECIFIC NOTIFICATION TYPES
// ============================================

export async function notifyProspectClientCreated(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.PROSPECT_CLIENT_CREATED,
        data: {
            clientName: params.clientName,
            groupName: params.groupName
        },
        ...params
    });
}

export async function notifyLoanCreated(params) {
    const type = params.isReloan ? NOTIFICATION_TYPES.RELOAN_CREATED : NOTIFICATION_TYPES.LOAN_CREATED;
    return createNotification({
        type,
        data: {
            clientName: params.clientName,
            amount: params.amount,
            loanCycle: params.loanCycle
        },
        ...params
    });
}

export async function notifyLoanApproved(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.LOAN_APPROVED,
        data: {
            clientName: params.clientName,
            amount: params.amount
        },
        ...params
    });
}

export async function notifyLoanRejected(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.LOAN_REJECTED,
        data: {
            clientName: params.clientName,
            rejectReason: params.rejectReason
        },
        ...params
    });
}

export async function notifyLoanOffset(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.LOAN_OFFSET,
        data: {
            clientName: params.clientName,
            previousBalance: params.previousBalance
        },
        ...params
    });
}

export async function notifyWithdrawal(params) {
    const type = params.isCsf ? NOTIFICATION_TYPES.CSF_WITHDRAWAL : NOTIFICATION_TYPES.MCBU_WITHDRAWAL;
    return createNotification({
        type,
        data: {
            clientName: params.clientName,
            amount: params.amount
        },
        ...params
    });
}

export async function notifyWithdrawalApproved(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.MCBU_WITHDRAWAL_APPROVED,
        data: {
            clientName: params.clientName,
            amount: params.amount,
            isCsf: params.isCsf
        },
        ...params
    });
}

export async function notifyWithdrawalRejected(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.MCBU_WITHDRAWAL_REJECTED,
        data: {
            clientName: params.clientName,
            rejectReason: params.rejectReason,
            isCsf: params.isCsf
        },
        ...params
    });
}

export async function notifyGroupLeaderUpdated(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.GROUP_LEADER_UPDATED,
        data: {
            clientName: params.clientName,
            groupName: params.groupName,
            isGroupLeader: params.isGroupLeader
        },
        ...params
    });
}

export async function notifyClientDelinquent(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.CLIENT_DELINQUENT_MARKED,
        data: {
            clientName: params.clientName,
            isDelinquent: params.isDelinquent
        },
        ...params
    });
}

export async function notifyDenominationCreated(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.DENOMINATION_CREATED,
        data: {
            groupName: params.groupName,
            totalCollection: params.totalCollection
        },
        ...params
    });
}

export async function notifyDenominationApproved(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.DENOMINATION_APPROVED,
        data: {
            groupName: params.groupName
        },
        ...params
    });
}

export async function notifyDenominationRejected(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.DENOMINATION_REJECTED,
        data: {
            groupName: params.groupName,
            rejectReason: params.rejectReason
        },
        ...params
    });
}

export async function notifyTransferClient(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.TRANSFER_CLIENT,
        data: {
            clientName: params.clientName,
            sourceGroup: params.sourceGroup,
            targetGroup: params.targetGroup
        },
        ...params
    });
}

export async function notifyTransferClientApproved(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.TRANSFER_CLIENT_APPROVED,
        data: {
            clientName: params.clientName,
            targetGroup: params.targetGroup
        },
        ...params
    });
}

export async function notifyTransferClientRejected(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.TRANSFER_CLIENT_REJECTED,
        data: {
            clientName: params.clientName,
            rejectReason: params.rejectReason
        },
        ...params
    });
}

export async function notifyFundTransferApproved(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.FUND_TRANSFER_APPROVED,
        data: {
            amount: params.amount,
            giverBranch: params.giverBranch,
            receiverBranch: params.receiverBranch
        },
        ...params
    });
}

export async function notifyFundTransferRejected(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.FUND_TRANSFER_REJECTED,
        data: {
            rejectReason: params.rejectReason
        },
        ...params
    });
}

export async function notifyTransactionClosed(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.TRANSACTION_CLOSED,
        data: {
            loName: params.loName,
            date: params.date
        },
        ...params
    });
}

export async function notifyBranchTransactionApproved(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.BRANCH_TRANSACTION_APPROVED,
        data: {
            branchName: params.branchName,
            date: params.date
        },
        ...params
    });
}

export async function notifySuccessiveDelinquent(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.SUCCESSIVE_DELINQUENT_TRANSACTION,
        data: {
            clientName: params.clientName,
            mispaymentCount: params.mispaymentCount,
            loName: params.loName,
            branchName: params.branchName,
            groupName: params.groupName
        },
        ...params
    });
}

export async function notifyDelinquentAsReloaner(params) {
    return createNotification({
        type: NOTIFICATION_TYPES.DELINQUENT_CLIENT_AS_RELOANER,
        data: {
            clientName: params.clientName,
            loName: params.loName,
            branchName: params.branchName,
            groupName: params.groupName
        },
        ...params
    });
}

// ============================================
// SUPPORT TICKETS
// ============================================

/**
 * Tell people about a ticket event. One notification per recipient (their own read state).
 * Several updates on the same ticket before the person looks (for example five replies) keep ONE unread row per
 * event type: its text and time are refreshed instead of adding a new row, so the bell does not fill up.
 *
 *   type        one of TICKET_TYPES
 *   ticket      { _id, ticket_no }
 *   recipients  [{ id, name }]   (the actor is dropped automatically)
 *   title / message   shown in the bell and the pop-up
 *   actor       { id, name } who did it
 * Never throws: a failed notification must not fail the ticket action.
 */
export async function notifyTicket({ type, ticket, recipients = [], title, message, actor }) {
    try {
        if (!isTicketType(type) || !ticket?._id) return 0;
        const ids = [...new Set(recipients.map((r) => r?.id).filter((id) => id && id !== actor?.id))];
        const now = moment().format('YYYY-MM-DD HH:mm:ss');
        const rowTitle = `${ticket.ticket_no || 'Ticket'} · ${title}`;
        const data = { caseId: ticket._id, ticketNo: ticket.ticket_no || null, url: `/tickets/${ticket._id}` };
        let sent = 0;
        for (const recipientId of ids) {
            const existing = await graph.query(queryQl(NOTIFICATION_TYPE('existing'), {
                where: { recipient_id: { _eq: recipientId }, type: { _eq: type }, title: { _eq: rowTitle }, is_read: { _eq: false } },
                limit: 1,
            })).then((r) => r.data?.existing?.[0]).catch(() => null);
            if (existing) {
                await graph.mutation(updateQl(NOTIFICATION_TYPE('updateNotification'), {
                    set: { message: String(message).slice(0, 500), date_added: now, date_modified: now, created_by: actor?.id || null, created_by_name: actor?.name || null },
                    where: { _id: { _eq: existing._id } },
                }));
                sent++;
                continue;
            }
            const made = await createNotification({
                type, data: { ...data, title: rowTitle, message: String(message).slice(0, 500) },
                recipientId, createdBy: actor?.id, createdByName: actor?.name,
            });
            if (made) sent++;
        }
        return sent;
    } catch (error) {
        console.error('Failed to notify ticket event:', error.message);
        return 0;
    }
}
