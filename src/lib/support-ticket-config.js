// src/lib/support-ticket-config.js
// Pure module (UI + API): categories, statuses, priorities and who may do what on a support ticket.
// Tickets live in support_cases (019 + 023). The pasted-report flow (support/cases page) and the ticket portal share the table.

export const CATEGORIES = {
    'data-fix': {
        label: 'Data fix',
        help: 'A client, loan or collection record shows a wrong amount or status.',
        subs: {
            'csf-in': 'CSF In', mcbu: 'MCBU', 'csf-adjust': 'CSF adjust', 'revert-offset': 'Revert / offset',
            'slot-addition': 'Add slots', 'reopen-transaction': 'Reopen a closed day', 'loan-fields': 'Loan details', 'wrong-amount': 'Wrong amount', other: 'Other',
        },
    },
    report: {
        label: 'Report or DCS',
        help: 'A report, the DCS or a branch total does not match.',
        subs: { 'beginning-balance': 'Beginning balance', 'ee-er': 'EE / ER', wtax: 'Wtax', totals: 'Totals do not match', other: 'Other' },
    },
    'lock-access': {
        label: 'Lock or access',
        help: 'A group is locked, a day cannot be closed, or you cannot log in or open a page.',
        subs: { 'group-lock': 'Group lock / cannot close day', 'account-access': 'Account or role access', login: 'Login problem', other: 'Other' },
    },
    bug: { label: 'System problem', help: 'Something in the system is broken or shows an error.', subs: { error: 'Error message', slow: 'Slow or stuck', other: 'Other' } },
    request: { label: 'Question or request', help: 'How do I...? Or an idea for the system.', subs: { 'how-to': 'How to', feature: 'New feature / change', other: 'Other' } },
};
export const CATEGORY_KEYS = Object.keys(CATEGORIES);
export const categoryLabel = (c) => CATEGORIES[c]?.label ?? 'Not set';
export const subcategoryLabel = (c, s) => CATEGORIES[c]?.subs?.[s] ?? s ?? '';

// map the old pasted-report "concern" onto a category, so old and new cases read the same way
export const CONCERN_TO_CATEGORY = {
    'csf-in': ['data-fix', 'csf-in'], mcbu: ['data-fix', 'mcbu'], 'mcbu-interest': ['data-fix', 'mcbu'], 'csf-adjust': ['data-fix', 'csf-adjust'],
    'revert-offset': ['data-fix', 'revert-offset'], slots: ['data-fix', 'slot-addition'], reopen: ['data-fix', 'reopen-transaction'],
    'loan-fees': ['data-fix', 'loan-fields'], 'claimed-date': ['data-fix', 'other'], 'mcbu-return': ['data-fix', 'wrong-amount'], 'active-loan': ['data-fix', 'wrong-amount'],
    custom: ['data-fix', 'other'], lock: ['lock-access', 'group-lock'], 'branch-money': ['report', 'other'],
};

export const STATUS = {
    open:          { label: 'Open',                tone: 'amber', active: true },
    'in-progress': { label: 'In progress',         tone: 'blue',  active: true },
    waiting:       { label: 'Waiting on requester', tone: 'gray',  active: true },
    escalated:     { label: 'Escalated to dev',    tone: 'purple', active: true },
    resolved:      { label: 'Resolved',            tone: 'green', active: false },
    closed:        { label: 'Closed',              tone: 'gray',  active: false },
    'not-handled': { label: 'Not handled',         tone: 'gray',  active: false },
    cancelled:     { label: 'Cancelled',           tone: 'gray',  active: false },
    done:          { label: 'Done',                tone: 'green', active: false }, // legacy (pasted-report flow): treated as closed
};
export const STATUS_KEYS = Object.keys(STATUS);
export const ACTIVE_STATUSES = STATUS_KEYS.filter((s) => STATUS[s].active);
export const FINISHED_STATUSES = STATUS_KEYS.filter((s) => !STATUS[s].active);
export const statusLabel = (s) => STATUS[s]?.label ?? s ?? '';
export const isActiveStatus = (s) => !!STATUS[s]?.active;
// statuses support can set by hand (claiming sets in-progress by itself)
export const SUPPORT_SETTABLE = ['open', 'in-progress', 'waiting', 'escalated', 'resolved', 'closed', 'not-handled'];
// a note is required when the ticket leaves the active list
export const NOTE_REQUIRED = ['resolved', 'closed', 'not-handled'];
export const MIN_NOTE_LENGTH = 10;

export const PRIORITY = { normal: 'Normal', high: 'High', urgent: 'Urgent' };
export const PRIORITY_KEYS = Object.keys(PRIORITY);
// the requester never picks the priority (everything would be urgent): the category suggests it, support can change it
export const defaultPriority = (category, subcategory) => (category === 'report' || subcategory === 'group-lock' || subcategory === 'reopen-transaction' ? 'high' : 'normal');

export const LIMITS = { title: 120, description: 4000, comment: 2000, note: 500 };
