// src/pages/tickets/[id].js
// One ticket: details, the conversation, and (support only) take / assign / status / duplicate / internal notes.
import React, { useCallback, useEffect, useState } from 'react';
import { useSelector, useDispatch } from 'react-redux';
import { useRouter } from 'next/router';
import Link from 'next/link';
import { toast } from 'react-toastify';
import Layout from '@/components/Layout';
import Spinner from '@/components/Spinner';
import SupportTabs from '@/components/support/SupportTabs';
import { Btn, Card } from '@/components/support/ui';
import { StatusChip, PriorityChip, when, ago, tget, tpost, fieldCls, markTicketNotificationsRead } from '@/components/tickets/ticket-ui';
import { fetchUnreadCount } from '@/redux/actions/notificationActions';
import { CATEGORIES, PRIORITY, SUPPORT_SETTABLE, NOTE_REQUIRED, STATUS, categoryLabel, subcategoryLabel, statusLabel } from '@/lib/support-ticket-config';

const Meta = ({ label, children }) => (<div><div className="text-xs font-medium text-gray-500">{label}</div><div className="text-sm text-gray-900">{children || '—'}</div></div>);

function EventRow({ ev }) {
    const m = ev.meta ?? {};
    let text = null;
    if (ev.event_type === 'status') text = m.to === 'reopened' ? 'reopened the ticket' : `changed the status: ${statusLabel(m.from)} → ${statusLabel(m.to)}`;
    else if (ev.event_type === 'assigned') text = m.to ? (m.self ? 'took the ticket' : `assigned it to ${m.to}`) : 'released the ticket back to the inbox';
    else if (ev.event_type === 'priority') text = `changed the priority: ${PRIORITY[m.from] ?? m.from} → ${PRIORITY[m.to] ?? m.to}`;
    else if (ev.event_type === 'category') text = `changed the category to ${categoryLabel(m.to)}`;
    else if (ev.event_type === 'duplicate') text = m.of ? `closed it as a duplicate of ${m.ticket_no ?? 'another ticket'}` : null;
    if (ev.event_type === 'created') return null; // the description is shown at the top
    if (text) {
        return (<div className="py-1.5 text-xs text-gray-500"><b className="font-medium text-gray-700">{ev.actor_name || 'Someone'}</b> {text} · {ago(ev.created_at)}{ev.body ? <div className="mt-1 rounded bg-gray-50 p-2 text-sm text-gray-700">{ev.body}</div> : null}</div>);
    }
    const internal = ev.is_internal;
    return (
        <div className={`rounded-lg border p-3 ${internal ? 'border-amber-200 bg-amber-50' : 'border-gray-200 bg-white'}`}>
            <div className="mb-1 flex items-center gap-2 text-xs text-gray-500">
                <b className="font-medium text-gray-800">{ev.actor_name || 'Someone'}</b>
                {ev.actor_role === 'support' && <span className="rounded bg-primary-4 px-1.5 py-0.5 text-[11px] text-primary-2">Support</span>}
                {internal && <span className="rounded bg-amber-200 px-1.5 py-0.5 text-[11px] text-amber-900">Internal note · only support sees this</span>}
                <span>{ago(ev.created_at)}</span>
            </div>
            <div className="whitespace-pre-wrap text-sm text-gray-900">{ev.body}</div>
        </div>
    );
}

export default function TicketPage() {
    const router = useRouter();
    const dispatch = useDispatch();
    const user = useSelector((s) => s.user.data);
    const id = router.query.id;
    const [d, setD] = useState(null);
    const [error, setError] = useState(null);
    const [busy, setBusy] = useState(false);
    const [body, setBody] = useState('');
    const [internal, setInternal] = useState(false);
    const [status, setStatus] = useState('');
    const [note, setNote] = useState('');
    const [staffList, setStaffList] = useState([]);
    const [dupRef, setDupRef] = useState('');
    const [reopenNote, setReopenNote] = useState('');

    const load = useCallback(async () => {
        if (!id) return;
        try {
            const r = await tget({ id: String(id) });
            if (!r.success) { setError(r.message || 'Could not open the ticket.'); return; }
            setD(r); setError(null);
        } catch (e) { setError(e?.message || 'Could not open the ticket.'); }
    }, [id]);

    useEffect(() => { load(); }, [load]);
    // opening the ticket reads its notifications
    useEffect(() => { if (id && user) markTicketNotificationsRead(String(id)).then((n) => { if (n) dispatch(fetchUnreadCount()); }); }, [id, user, dispatch]);
    // keep the conversation fresh while the page is open
    useEffect(() => {
        if (!id) return undefined;
        const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30000);
        return () => clearInterval(t);
    }, [id, load]);
    useEffect(() => { if (d?.can?.staff && !staffList.length) tget({ staff: '1' }).then((r) => r.success && setStaffList(r.staff)).catch(() => {}); }, [d?.can?.staff]); // eslint-disable-line react-hooks/exhaustive-deps

    async function act(payload, okMsg) {
        setBusy(true);
        try {
            const r = await tpost({ id, ...payload });
            if (r.success) { if (okMsg) toast.success(okMsg); await load(); return true; }
            toast.error(r.message || 'That did not work.'); if (r.taken) await load();
            return false;
        } catch (e) { toast.error(e?.message || 'That did not work.'); return false; } finally { setBusy(false); }
    }

    if (error) return <Layout><div className="mx-auto max-w-2xl space-y-3 py-10 text-center"><p className="text-gray-800">{error}</p><Link href="/tickets" className="text-primary-2 hover:underline">← Back to tickets</Link></div></Layout>;
    if (!d) return <Layout><div className="py-16 text-center"><Spinner /></div></Layout>;

    const { ticket: t, can, events, edits, duplicates, original } = d;
    const sendComment = async () => { if (await act({ action: 'comment', body, internal }, internal ? 'Note saved.' : 'Reply sent.')) { setBody(''); setInternal(false); } };
    const editorLink = t.client_id ? `/support/transaction-editor?client=${encodeURIComponent(t.client_id)}${t.loan_id ? `&loan=${encodeURIComponent(t.loan_id)}` : ''}` : '/support/transaction-editor';

    return (
        <Layout>
            <div className="mx-auto w-full max-w-[1500px] space-y-4">
                {can.staff && <SupportTabs />}
                <Link href="/tickets" className="text-sm text-primary-2 hover:underline">← Tickets</Link>

                <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-sm text-gray-500">{t.ticket_no}</span><StatusChip status={t.status} /><PriorityChip priority={t.priority} /></div>
                        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-gray-900">{t.title || t.client_name || 'Reported case'}</h1>
                    </div>
                    {can.claim && <Btn disabled={busy} onClick={() => act({ action: 'claim' }, 'The ticket is yours.')}>Take this ticket</Btn>}
                    {!can.owner && !can.staff && <Btn variant="secondary" disabled={busy} onClick={() => act({ action: d.watching ? 'unfollow' : 'follow' }, d.watching ? 'Unfollowed.' : 'Following.')}>{d.watching ? 'Stop following' : 'Follow'}</Btn>}
                </div>

                {original && <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">This ticket was closed as a duplicate of <Link className="font-semibold underline" href={`/tickets/${original._id}`}>{original.ticket_no}</Link>. Updates will come from that ticket.</div>}

                <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
                    <div className="space-y-4">
                        <Card title="What was reported">
                            <p className="whitespace-pre-wrap text-sm text-gray-900">{t.description || t.report_text || '—'}</p>
                            {(t.client_name || t.group_name || t.lo_name || t.slot_no || t.case_date) && (
                                <div className="mt-3 grid grid-cols-2 gap-3 border-t border-gray-100 pt-3 lg:grid-cols-3">
                                    <Meta label="Day">{t.case_date ? String(t.case_date).slice(0, 10) : null}</Meta>
                                    <Meta label="Client">{t.client_name}</Meta><Meta label="Group">{t.group_name}</Meta>
                                    <Meta label="Loan officer">{t.lo_name}</Meta><Meta label="Slot">{t.slot_no}</Meta>
                                </div>
                            )}
                        </Card>

                        <div className="space-y-2">
                            <h2 className="text-sm font-semibold text-gray-900">Conversation</h2>
                            {events.filter((e) => e.event_type !== 'created').length === 0 && <p className="text-sm text-gray-500">No replies yet.</p>}
                            {events.map((ev) => <EventRow key={ev._id} ev={ev} />)}
                        </div>

                        {can.comment && (
                            <Card title={can.staff ? 'Reply or leave a note' : 'Write a message'}>
                                <textarea className={`${fieldCls} min-h-[90px]`} value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} placeholder={internal ? 'Only the support team will see this note.' : 'Your message…'} />
                                <div className="mt-2 flex flex-wrap items-center gap-3">
                                    <Btn disabled={busy || !body.trim()} onClick={sendComment}>{internal ? 'Save note' : 'Send'}</Btn>
                                    {can.internal && <label className="flex items-center gap-2 text-sm text-gray-700"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal note (the requester will not see it)</label>}
                                </div>
                            </Card>
                        )}

                        {can.reopen && (
                            <Card title="Is it still not fixed?" tone="warn">
                                <textarea className={`${fieldCls} min-h-[70px]`} value={reopenNote} onChange={(e) => setReopenNote(e.target.value)} placeholder="Tell us what is still wrong…" />
                                <div className="mt-2"><Btn variant="secondary" disabled={busy || reopenNote.trim().length < 10} onClick={async () => { if (await act({ action: 'reopen', note: reopenNote }, 'Ticket reopened.')) setReopenNote(''); }}>Reopen the ticket</Btn></div>
                            </Card>
                        )}
                        {can.cancel && <div><Btn variant="secondary" disabled={busy} onClick={() => act({ action: 'cancel', note: 'Cancelled by the requester.' }, 'Ticket cancelled.')}>Cancel this ticket</Btn><span className="ml-2 text-xs text-gray-500">Only possible until support takes it.</span></div>}
                    </div>

                    <div className="space-y-4">
                        <Card title="Details">
                            <div className="grid grid-cols-2 gap-3">
                                <Meta label="Raised by">{t.requester_name || t.created_by_name}</Meta><Meta label="Branch">{t.branch_name}</Meta>
                                <Meta label="Handled by">{t.assignee_name || 'Not taken yet'}</Meta><Meta label="Category">{categoryLabel(t.category)}{t.subcategory ? ` · ${subcategoryLabel(t.category, t.subcategory)}` : ''}</Meta>
                                <Meta label="Raised">{when(t.created_at)}</Meta><Meta label="First reply">{t.first_response_at ? when(t.first_response_at) : null}</Meta>
                                {t.resolved_at && <Meta label="Finished">{when(t.resolved_at)}</Meta>}
                            </div>
                            {t.note && <p className="mt-3 rounded bg-gray-50 p-2 text-sm text-gray-700"><b>Closing note:</b> {t.note}</p>}
                        </Card>

                        {can.staff && (
                            <Card title="Support actions">
                                <div className="space-y-3">
                                    <label className="block text-xs font-medium text-gray-600">Status
                                        <select className={fieldCls} value={status} onChange={(e) => setStatus(e.target.value)}>
                                            <option value="">Change status…</option>
                                            {SUPPORT_SETTABLE.map((s) => <option key={s} value={s} disabled={s === t.status}>{STATUS[s].label}{s === t.status ? ' (current)' : ''}</option>)}
                                        </select>
                                    </label>
                                    {status && (<>
                                        <textarea className={`${fieldCls} min-h-[70px]`} value={note} onChange={(e) => setNote(e.target.value)} placeholder={NOTE_REQUIRED.includes(status) ? 'What was done, or why it is not handled (required)…' : 'Optional note for the requester…'} />
                                        <Btn disabled={busy || (NOTE_REQUIRED.includes(status) && note.trim().length < 10)} onClick={async () => { if (await act({ action: 'status', status, note }, `Status: ${statusLabel(status)}`)) { setStatus(''); setNote(''); } }}>Apply</Btn>
                                        {status === 'escalated' && <p className="text-xs text-gray-500">Escalated tickets appear in the "Escalated to dev" tab. Nobody is notified.</p>}
                                    </>)}
                                    <label className="block text-xs font-medium text-gray-600">Assign to
                                        <select className={fieldCls} value={t.assignee_id || ''} disabled={busy || !can.assign} onChange={(e) => act({ action: 'assign', assigneeId: e.target.value || null }, e.target.value ? 'Assigned.' : 'Released to the inbox.')}>
                                            <option value="">Nobody (inbox)</option>
                                            {staffList.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                                        </select>
                                    </label>
                                    <div className="grid grid-cols-2 gap-2">
                                        <label className="block text-xs font-medium text-gray-600">Priority
                                            <select className={fieldCls} value={t.priority} disabled={busy} onChange={(e) => act({ action: 'priority', priority: e.target.value }, 'Priority changed.')}>
                                                {Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                                            </select>
                                        </label>
                                        <label className="block text-xs font-medium text-gray-600">Category
                                            <select className={fieldCls} value={t.category || ''} disabled={busy} onChange={(e) => act({ action: 'category', category: e.target.value }, 'Category changed.')}>
                                                <option value="" disabled>Not set</option>
                                                {Object.entries(CATEGORIES).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
                                            </select>
                                        </label>
                                    </div>
                                    {can.duplicate && (
                                        <div>
                                            <div className="text-xs font-medium text-gray-600">Same as another ticket?</div>
                                            <div className="mt-1 flex gap-2"><input className={`${fieldCls} !mt-0`} placeholder="SUP-0012" value={dupRef} onChange={(e) => setDupRef(e.target.value)} />
                                                <Btn variant="secondary" disabled={busy || dupRef.trim().length < 4} onClick={async () => { if (await act({ action: 'duplicate', originalId: dupRef.trim() }, 'Closed as a duplicate.')) setDupRef(''); }}>Link</Btn></div>
                                            <p className="mt-1 text-xs text-gray-500">This ticket closes and its requester follows the other one.</p>
                                        </div>
                                    )}
                                    <div className="flex flex-wrap gap-2 border-t border-gray-100 pt-3">
                                        {t.category === 'data-fix' && <Link href={editorLink} className="text-sm text-primary-2 hover:underline">Open in Manual Editor →</Link>}
                                        <Link href="/support/cases" className="text-sm text-primary-2 hover:underline">Reported cases →</Link>
                                    </div>
                                </div>
                            </Card>
                        )}

                        {can.staff && duplicates.length > 0 && (
                            <Card title={`Duplicates (${duplicates.length})`}>
                                <ul className="space-y-1 text-sm">{duplicates.map((c) => <li key={c._id}><Link className="text-primary-2 hover:underline" href={`/tickets/${c._id}`}>{c.ticket_no}</Link> <span className="text-gray-600">{c.title} · {c.requester_name}</span></li>)}</ul>
                            </Card>
                        )}
                        {can.staff && edits.length > 0 && (
                            <Card title={`Changes made for this ticket (${edits.length})`}>
                                <ul className="space-y-1.5 text-sm">{edits.map((e) => <li key={e._id} className="text-gray-700"><span className="text-xs text-gray-500">{ago(e.edited_at)} · {e.user_name}</span><div>{e.entity_type}: {e.reason}</div></li>)}</ul>
                            </Card>
                        )}
                    </div>
                </div>
            </div>
        </Layout>
    );
}
