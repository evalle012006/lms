// src/pages/tickets/index.js
// Tickets for everyone: raise a ticket, follow your own. The support team also gets the shared inbox (take a ticket, work it).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { useRouter } from 'next/router';
import Link from 'next/link';
import { toast } from 'react-toastify';
import Layout from '@/components/Layout';
import Spinner from '@/components/Spinner';
import SupportTabs from '@/components/support/SupportTabs';
import { Btn } from '@/components/support/ui';
import { StatusChip, PriorityChip, ago, tget, tpost, fieldCls } from '@/components/tickets/ticket-ui';
import { canUseSupportEditor } from '@/lib/support-edit-config';
import { getRep } from '@/lib/roles';
import { CATEGORIES, STATUS, categoryLabel, subcategoryLabel } from '@/lib/support-ticket-config';

const STAFF_VIEWS = [
    ['unclaimed', 'Unclaimed', 'unclaimed'], ['assigned', 'Assigned to me', 'assigned'], ['escalated', 'Escalated to dev', 'escalated'],
    ['active', 'All active', 'active'], ['mine', 'Raised by me', 'mineActive'], ['all', 'Everything', null],
];

export default function TicketsPage() {
    const user = useSelector((s) => s.user.data);
    const router = useRouter();
    const staff = !!user && canUseSupportEditor(user);
    const manager = !!user && !staff && (getRep(user) ?? 9) <= 3;
    const defaultView = staff ? 'unclaimed' : 'mine';
    const view = String(router.query.view ?? defaultView);
    const [rows, setRows] = useState([]);
    const [more, setMore] = useState(false);
    const [counts, setCounts] = useState({});
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [q, setQ] = useState('');
    const [category, setCategory] = useState('');
    const [status, setStatus] = useState('');
    const seq = useRef(0);

    const load = useCallback(async (offset = 0) => {
        if (!user) return;
        const mine = ++seq.current;
        setLoading(true); setError(null);
        try {
            const params = { list: view, offset: String(offset), limit: '30', ...(q ? { q } : {}), ...(category ? { category } : {}), ...(status ? { status } : {}) };
            const r = await tget(params);
            if (mine !== seq.current) return; // a newer request replaced this one
            if (!r.success) { setError(r.message || 'Could not load the tickets.'); return; }
            setRows((prev) => (offset ? [...prev, ...r.tickets] : r.tickets)); setMore(r.hasMore);
        } catch (e) { if (mine === seq.current) setError(e?.message || 'Could not load the tickets.'); } finally { if (mine === seq.current) setLoading(false); }
    }, [user, view, q, category, status]);

    const loadCounts = useCallback(async () => { try { const r = await tget({ counts: '1' }); if (r.success) setCounts(r.counts); } catch (e) { /* tab numbers are optional */ } }, []);
    useEffect(() => { const t = setTimeout(() => load(0), q ? 300 : 0); return () => clearTimeout(t); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { if (user) loadCounts(); }, [user, loadCounts]);

    const go = (v) => router.replace({ pathname: '/tickets', query: v === defaultView ? {} : { view: v } }, undefined, { shallow: true });
    const take = async (t) => {
        const r = await tpost({ action: 'claim', id: t._id });
        if (r.success) { toast.success(`${t.ticket_no} is yours now.`); router.push(`/tickets/${t._id}`); }
        else { toast.error(r.message || 'Could not take the ticket.'); load(0); loadCounts(); }
    };

    const tabs = staff ? STAFF_VIEWS : [['mine', 'My tickets', 'mineActive'], ...(manager ? [['branch', 'Branch / area tickets', 'visibleActive']] : []), ['all', 'All mine', null]];
    
    return (
        <Layout>
            <div className="w-full max-w-[1500px] mx-auto space-y-4">
                {staff && <SupportTabs />}
                <div className="flex flex-wrap items-center gap-3">
                    <h1 className="text-2xl font-semibold tracking-tight text-gray-900">{staff ? 'Ticket inbox' : 'Tickets'}</h1>
                    <Link href="/tickets/new" className="ml-auto inline-flex items-center rounded-lg bg-primary-1 px-4 py-2 text-sm font-medium text-white hover:bg-primary-2">+ New ticket</Link>
                </div>

                <div className="flex gap-1.5 overflow-x-auto rounded-xl bg-gray-100 p-1.5" role="tablist">
                    {tabs.map(([key, label, countKey]) => {
                        const on = view === key;
                        const n = countKey ? counts[countKey] : null;
                        return (
                            <button key={key} role="tab" aria-selected={on} onClick={() => go(key)}
                                className={`flex items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-sm transition-colors ${on ? 'bg-white text-primary-2 font-semibold shadow-sm' : 'text-gray-600 hover:bg-white/60'}`}>
                                {label}
                                {n ? <span className={`rounded-full px-2 py-0.5 text-xs ${key === 'unclaimed' ? 'bg-red-100 text-red-700' : 'bg-gray-200 text-gray-700'}`}>{n}</span> : null}
                            </button>
                        );
                    })}
                </div>

                <div className="flex flex-wrap gap-2">
                    <input className={`${fieldCls} !mt-0 max-w-xs`} placeholder="Search ticket no., title, client, branch…" value={q} onChange={(e) => setQ(e.target.value)} />
                    <select className={`${fieldCls} !mt-0 max-w-[200px]`} value={category} onChange={(e) => setCategory(e.target.value)}>
                        <option value="">All categories</option>
                        {Object.entries(CATEGORIES).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
                    </select>
                    <select className={`${fieldCls} !mt-0 max-w-[200px]`} value={status} onChange={(e) => setStatus(e.target.value)}>
                        <option value="">Any status</option>
                        {Object.entries(STATUS).filter(([k]) => k !== 'done').map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
                    </select>
                </div>

                {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}

                <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
                    <table className="w-full text-sm">
                        <thead><tr className="text-left text-xs font-medium text-gray-500">
                            <th className="p-3">Ticket</th><th className="p-3">Category</th><th className="p-3">Status</th>
                            <th className="p-3">{staff ? 'Raised by' : 'Branch'}</th><th className="p-3">Handled by</th><th className="p-3">Updated</th>{staff && <th className="p-3" />}
                        </tr></thead>
                        <tbody>
                            {rows.map((t) => (
                                <tr key={t._id} className="cursor-pointer border-t border-gray-100 hover:bg-gray-50" onClick={() => router.push(`/tickets/${t._id}`)}>
                                    <td className="p-3 align-top">
                                        <div className="flex items-center gap-2"><span className="font-mono text-xs text-gray-500">{t.ticket_no}</span><PriorityChip priority={t.priority} /></div>
                                        <div className="font-medium text-gray-900">{t.title || t.client_name || 'Reported case'}</div>
                                        {(t.client_name || t.group_name) && <div className="text-xs text-gray-500">{[t.client_name, t.group_name].filter(Boolean).join(' · ')}</div>}
                                    </td>
                                    <td className="p-3 align-top text-gray-700">{categoryLabel(t.category)}{t.subcategory ? <div className="text-xs text-gray-500">{subcategoryLabel(t.category, t.subcategory)}</div> : null}</td>
                                    <td className="p-3 align-top"><StatusChip status={t.status} /></td>
                                    <td className="p-3 align-top text-gray-700">{staff ? (t.requester_name || t.created_by_name || '—') : (t.branch_name || '—')}{staff && t.branch_name ? <div className="text-xs text-gray-500">{t.branch_name}</div> : null}</td>
                                    <td className="p-3 align-top text-gray-700">{t.assignee_name || <span className="text-gray-400">Not taken yet</span>}</td>
                                    <td className="p-3 align-top text-gray-500 whitespace-nowrap">{ago(t.updated_at || t.created_at)}</td>
                                    {staff && <td className="p-3 align-top text-right" onClick={(e) => e.stopPropagation()}>
                                        {!t.assignee_id && ['open', 'waiting', 'escalated'].includes(t.status) && <Btn variant="outline" onClick={() => take(t)}>Take</Btn>}
                                    </td>}
                                </tr>
                            ))}
                            {!loading && !rows.length && <tr><td colSpan={7} className="p-8 text-center text-gray-500">{view === 'unclaimed' ? 'Nothing is waiting. The inbox is clear.' : 'No tickets here.'}</td></tr>}
                        </tbody>
                    </table>
                </div>
                {loading && <div className="py-4 text-center"><Spinner /></div>}
                {more && !loading && <div className="text-center"><Btn variant="secondary" onClick={() => load(rows.length)}>Show more</Btn></div>}
            </div>
        </Layout>
    );
}
