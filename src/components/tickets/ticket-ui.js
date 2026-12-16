// Small shared pieces for the ticket pages (list, new, detail) and the notification pop-up.
import React from 'react';
import moment from 'moment';
import { fetchWrapper } from '@/lib/fetch-wrapper';
import { getApiBaseUrl } from '@/lib/constants';
import { STATUS, PRIORITY } from '@/lib/support-ticket-config';

export const tapi = (p = '') => getApiBaseUrl() + 'tickets' + p;
export const tget = (qs) => fetchWrapper.get(tapi('?' + new URLSearchParams(qs).toString()));
export const tpost = (body) => fetchWrapper.post(tapi(), body);

const TONE = {
    amber: 'bg-amber-100 text-amber-800', blue: 'bg-blue-100 text-blue-800', gray: 'bg-gray-100 text-gray-700',
    green: 'bg-green-100 text-green-800', purple: 'bg-purple-100 text-purple-800', red: 'bg-red-100 text-red-800',
};
export const StatusChip = ({ status }) => (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${TONE[STATUS[status]?.tone] ?? TONE.gray}`}>{STATUS[status]?.label ?? status ?? '—'}</span>
);
export const PriorityChip = ({ priority }) => {
    if (!priority || priority === 'normal') return null;
    return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${priority === 'urgent' ? TONE.red : TONE.amber}`}>{PRIORITY[priority] ?? priority}</span>;
};

export const ago = (d) => {
    if (!d) return '—';
    const m = moment(d);
    if (!m.isValid()) return '—';
    const mins = moment().diff(m, 'minutes');
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    if (mins < 60 * 24) return `${Math.floor(mins / 60)}h ago`;
    if (mins < 60 * 24 * 7) return `${Math.floor(mins / 1440)}d ago`;
    return m.format('MMM D, YYYY');
};
export const when = (d) => (d ? moment(d).format('MMM D, YYYY h:mm A') : '—');

// notifications.data may come back as an object or as a JSON string
export const notifData = (n) => {
    const d = n?.data;
    if (!d) return {};
    if (typeof d === 'object') return d;
    try { return JSON.parse(d); } catch (e) { return {}; }
};

/** Mark the unread notifications of one ticket as read (called when its page opens). Returns how many were marked. */
export async function markTicketNotificationsRead(caseId) {
    try {
        const types = 'ticket_created,ticket_assigned,ticket_status,ticket_comment,ticket_duplicate';
        const res = await fetchWrapper.get(`${getApiBaseUrl()}notifications/list?limit=50&offset=0&unreadOnly=true&types=${types}`);
        const ids = (res?.notifications ?? []).filter((n) => notifData(n).caseId === caseId).map((n) => n._id);
        if (!ids.length) return 0;
        await fetchWrapper.post('/api/v2/notifications/mark-read', { notificationIds: ids });
        return ids.length;
    } catch (e) { return 0; }
}

export const fieldCls = 'mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-primary-1/40';
