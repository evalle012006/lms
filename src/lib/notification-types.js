// src/lib/notification-types.js
// Pure module (UI + API). Which notification types are ALWAYS on, whatever the "general notifications" switch
// (systemSettings.enableNotifications) says.
//   * COMPLIANCE   delinquent alerts: always created, shown only in the dashboard alerts modal (unchanged).
//   * TICKET       support ticket updates: always created, shown in the bell, the notifications page, the dashboard
//                  card and as a pop-up. They are addressed to one user (notifications.recipient_id).
// Everything else (loan approved, cash collection saved, ...) still follows the switch.

export const COMPLIANCE_TYPES = ['successive_delinquent_transaction', 'delinquent_client_as_reloaner'];

export const TICKET_TYPES = {
    CREATED: 'ticket_created',     // a new ticket reached the support inbox (sent to every support user)
    ASSIGNED: 'ticket_assigned',   // claimed / assigned: tells the requester who is on it, or tells the new assignee
    STATUS: 'ticket_status',       // waiting / resolved / closed / reopened / not handled / escalated
    COMMENT: 'ticket_comment',     // a public reply (internal notes never notify the requester)
    DUPLICATE: 'ticket_duplicate', // closed as a duplicate of another ticket
};
export const TICKET_TYPE_LIST = Object.values(TICKET_TYPES);

export const isTicketType = (t) => TICKET_TYPE_LIST.includes(t);
export const isComplianceType = (t) => COMPLIANCE_TYPES.includes(t);
// what the bell / notifications page may show when the general switch is OFF
export const ALWAYS_ON_VISIBLE_TYPES = TICKET_TYPE_LIST;
