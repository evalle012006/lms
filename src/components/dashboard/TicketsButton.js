// Dashboard button for support tickets: shows the updates waiting for you and, on click, a small panel with the latest ones.
// Same look as the Delinquent / Duplicate alert buttons. Available to every role.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useSelector } from 'react-redux';
import { Ticket } from 'lucide-react';
import { fetchWrapper } from '@/lib/fetch-wrapper';
import { getApiBaseUrl } from '@/lib/constants';
import { TICKET_TYPE_LIST } from '@/lib/notification-types';
import { ago, notifData, tget } from '@/components/tickets/ticket-ui';

export default function TicketsButton() {
    const user = useSelector((s) => s.user.data);
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [updates, setUpdates] = useState([]);
    const [unread, setUnread] = useState(0);
    const [counts, setCounts] = useState({});
    const [isStaff, setIsStaff] = useState(false);
    const box = useRef(null);

    const load = useCallback(async () => {
        if (!user?._id) return;
        try {
            const [n, c] = await Promise.all([
                fetchWrapper.get(`${getApiBaseUrl()}notifications/list?limit=6&offset=0&types=${TICKET_TYPE_LIST.join(',')}`),
                tget({ counts: '1' }),
            ]);
            if (n?.success) { setUpdates(n.notifications ?? []); setUnread(n.unreadCount ?? 0); }
            if (c?.success) { setCounts(c.counts ?? {}); setIsStaff(!!c.isStaff); }
        } catch (e) { /* the button just shows no numbers */ }
    }, [user?._id]);

    useEffect(() => {
        load();
        const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60000);
        return () => clearInterval(t);
    }, [load]);
    useEffect(() => {
        const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
        document.addEventListener('mousedown', away);
        return () => document.removeEventListener('mousedown', away);
    }, []);

    const badge = unread > 0 ? unread : (isStaff ? counts.unclaimed : counts.mineActive) || 0;
    return (
        <div className="relative" ref={box}>
            <button onClick={() => { setOpen((v) => !v); if (!open) load(); }}
                className={`relative flex items-center gap-2 px-4 py-2.5 rounded-lg shadow-sm border font-medium text-sm transition-all duration-200 ${unread > 0 ? 'bg-blue-50 border-blue-300 text-blue-700 hover:bg-blue-100' : 'bg-white border-gray-300 text-gray-600 hover:bg-gray-50'}`}>
                <Ticket className={`w-4 h-4 ${unread > 0 ? 'text-blue-500' : 'text-gray-400'}`} />
                <span>Tickets</span>
                {badge > 0 && <span className={`px-2 py-0.5 rounded-full text-xs font-bold text-white ${unread > 0 ? 'bg-blue-600 animate-pulse' : isStaff ? 'bg-red-500' : 'bg-gray-400'}`}>{badge}</span>}
            </button>
            {open && (
                <div className="absolute right-0 z-40 mt-2 w-96 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-xl">
                    <div className="flex items-center justify-between border-b border-gray-200 bg-gray-50 px-4 py-3">
                        <span className="text-sm font-semibold text-gray-900">Ticket updates</span>
                        <Link href="/tickets/new" className="text-xs font-medium text-blue-600 hover:underline">+ New ticket</Link>
                    </div>
                    <div className="grid grid-cols-2 gap-2 border-b border-gray-100 px-4 py-2 text-xs text-gray-600">
                        <span>My open tickets: <b className="text-gray-900">{counts.mineActive ?? 0}</b></span>
                        {isStaff ? <span>Unclaimed: <b className="text-gray-900">{counts.unclaimed ?? 0}</b></span> : <span />}
                        {isStaff && <span>Assigned to me: <b className="text-gray-900">{counts.assigned ?? 0}</b></span>}
                        {isStaff && <span>Escalated: <b className="text-gray-900">{counts.escalated ?? 0}</b></span>}
                    </div>
                    <ul className="max-h-72 divide-y divide-gray-100 overflow-y-auto">
                        {updates.length === 0 && <li className="px-4 py-6 text-center text-sm text-gray-500">No ticket updates yet.</li>}
                        {updates.map((n) => (
                            <li key={n._id}>
                                <button className={`w-full px-4 py-2.5 text-left hover:bg-gray-50 ${n.is_read ? '' : 'bg-blue-50'}`} onClick={() => { setOpen(false); router.push(notifData(n).url || '/tickets'); }}>
                                    <div className="flex items-center justify-between gap-2"><span className="truncate text-sm font-medium text-gray-900">{n.title}</span>{!n.is_read && <span className="h-2 w-2 flex-shrink-0 rounded-full bg-blue-600" />}</div>
                                    <div className="truncate text-sm text-gray-600">{n.message}</div>
                                    <div className="text-xs text-gray-400">{ago(n.date_added)}</div>
                                </button>
                            </li>
                        ))}
                    </ul>
                    <Link href="/tickets" className="block border-t border-gray-200 px-4 py-2.5 text-center text-sm font-medium text-blue-600 hover:bg-gray-50">{isStaff ? 'Open the inbox' : 'See all my tickets'}</Link>
                </div>
            )}
        </div>
    );
}
