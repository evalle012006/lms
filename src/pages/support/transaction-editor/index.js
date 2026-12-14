// src/pages/support/transaction-editor/index.js
// Support Transaction Editor: find a client -> pick a loan -> edit the loan / cash collections / bad debt / withdrawals / client.
// Every save is validated server-side and written to support_edits (+ audit_logs).
import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useSelector } from 'react-redux';
import { useRouter } from 'next/router';
import moment from 'moment';
import Layout from '@/components/Layout';
import Spinner from '@/components/Spinner';
import RecordEditor from '@/components/support/RecordEditor';
import EditTrail from '@/components/support/EditTrail';
import BrowsePanel from '@/components/support/BrowsePanel';
import RestoreCollection from '@/components/support/RestoreCollection';
import AnalyzePanel from '@/components/support/AnalyzePanel';
import RevertTransaction from '@/components/support/RevertTransaction';
import AdjustPanel from '@/components/support/AdjustPanel';
import SupportTabs from '@/components/support/SupportTabs';
import GroupLockBar from '@/components/support/GroupLockBar';
import { StatusChip, Btn, IdTag } from '@/components/support/ui';
import { fetchWrapper } from '@/lib/fetch-wrapper';
import { getApiBaseUrl } from '@/lib/constants';
import { canUseSupportEditor } from '@/lib/support-edit-config';

const api = (p) => getApiBaseUrl() + 'support/' + p;
const ROW_TABS = ['cashCollections', 'badDebtCollections', 'mcbu_withdrawals', 'unclaimed_amount_transactions']; // tabs that list a loan's records
const clientOf = (loan, client) => encodeURIComponent(loan?.clientId ?? client?._id ?? '');
const TABS = [
    { key: 'client', label: 'Client' },
    { key: 'loans', label: 'Loan' },
    { key: 'cashCollections', label: 'Cash collections' },
    { key: 'badDebtCollections', label: 'Bad debt' },
    { key: 'mcbu_withdrawals', label: 'Withdrawals' },
    { key: 'unclaimed_amount_transactions', label: 'Unclaimed / claimed' },
];
// remarks is stored either as text or as an object { label, value } (e.g. “Matured Past Due”)
const remarkText = (v) => (v && typeof v === 'object' ? v.label ?? v.value ?? '—' : v || '—');
const peso = (n) => Number(n ?? 0).toLocaleString('en-PH', { minimumFractionDigits: 2 });

const SupportTransactionEditorPage = () => {
    const currentUser = useSelector((s) => s.user.data);
    const router = useRouter();

    const [q, setQ] = useState('');
    const [searching, setSearching] = useState(false);
    const [clients, setClients] = useState(null);
    const [client, setClient] = useState(null);
    const [loan, setLoan] = useState(null);
    const [tab, setTab] = useState('loans');
    const [rows, setRows] = useState([]);
    const [rowLimit, setRowLimit] = useState(15); // newest rows shown in the list; "Show more" raises it
    const [hasMore, setHasMore] = useState(false);
    const [rowId, setRowId] = useState(null);
    const [mode, setMode] = useState('browse'); // 'browse' (branch > LO > group) | 'client'
    const [from, setFrom] = useState('');     // date window for the row list (old transactions)
    const [to, setTo] = useState('');
    const [loaded, setLoaded] = useState(null);   // { record, fields, entity }
    const [restoring, setRestoring] = useState(true); // true until the URL state (refresh) has been applied
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [note, setNote] = useState(null);       // short info line after a save
    const [recon, setRecon] = useState(null);     // { loanId, items, latest } — loan vs its collection rows
    const [analyzeTick, setAnalyzeTick] = useState(0); // bumped after a save so the Analyze result (now stale) is cleared
    const [reloadTick, setReloadTick] = useState(0); // bumped to force the current tab to load again when nothing else it depends on changed
    const dismissed = useRef({}); // loanId -> Set of reconcile suggestions the support chose to skip
    const [prefill, setPrefill] = useState(null); // { entity, draft, reason } handed to an editor (loan sync / Analyze > Repair)
    const [lockMine, setLockMine] = useState(false);
    const [navRows, setNavRows] = useState(null);   // every row of the open loan (newest first), so the open record can step to the day before / after
    const [editorDirty, setEditorDirty] = useState(false);
    const [navMsg, setNavMsg] = useState(null);
    const [browseGroupId, setBrowseGroupId] = useState(null); // the group open in the browser (before any client is picked)
    const [queue, setQueue] = useState(null); // the list the client came from (group's loans / search results): [{ clientId, loanId?, name, client? }]

    useEffect(() => {
        if (currentUser && !canUseSupportEditor(currentUser)) router.replace('/');
    }, [currentUser, router]);

    async function search(e) {
        e?.preventDefault();
        setSearching(true); setError(null);
        try {
            const res = await fetchWrapper.get(api('search') + '?q=' + encodeURIComponent(q.trim()));
            if (!res.success) { setError(res.message); setClients(null); return; }
            setClients(res.clients);
        } finally { setSearching(false); }
    }

    // load whatever the current tab needs
    const loadTab = useCallback(async () => {
        if (!client) return;
        setLoading(true); setError(null); setLoaded(null);
        try {
            if (tab === 'client') {
                const res = await fetchWrapper.get(api('record') + `?entity=client&id=${encodeURIComponent(client._id)}`);
                res.success ? setLoaded({ ...res }) : setError(res.message);
            } else if (tab === 'loans') {
                if (!loan) return;
                const res = await fetchWrapper.get(api('record') + `?entity=loans&id=${encodeURIComponent(loan._id)}`);
                res.success ? setLoaded({ ...res }) : setError(res.message);
            } else {
                if (!loan) return;
                if (!rowId) {
                    const res = await fetchWrapper.get(api('record') + `?entity=${tab}&loanId=${encodeURIComponent(loan._id)}&clientId=${clientOf(loan, client)}${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}&limit=${from || to ? 200 : rowLimit}`);
                    if (res.success) { setRows(res.rows); setHasMore(!!res.hasMore); } else setError(res.message);
                } else {
                    const res = await fetchWrapper.get(api('record') + `?entity=${tab}&id=${encodeURIComponent(rowId)}`);
                    res.success ? setLoaded({ ...res }) : setError(res.message);
                }
            }
        } finally { setLoading(false); }
    }, [client, loan, tab, rowId, from, to, reloadTick, rowLimit]);
    useEffect(() => { setRowLimit(15); }, [loan?._id, tab]); // a different loan / tab starts from the newest rows again

    useEffect(() => { loadTab(); }, [loadTab]);
    useEffect(() => { // the day list for the Older / Newer buttons, loaded once when a record is opened
        setNavRows(null); setNavMsg(null);
        if (!loan || !rowId || !ROW_TABS.includes(tab)) return undefined;
        let off = false;
        fetchWrapper.get(api('record') + `?entity=${tab}&loanId=${encodeURIComponent(loan._id)}&clientId=${clientOf(loan, client)}&limit=200`).then((r) => { if (!off && r.success) setNavRows(r.rows); }).catch(() => {});
        return () => { off = true; };
    }, [loan?._id, tab, !!rowId]); // eslint-disable-line react-hooks/exhaustive-deps

    async function checkLoan(loanId = loan?._id, afterEdit = false, editedRowId = null) {
        if (!loanId) return;
        const res = await fetchWrapper.get(api('reconcile') + '?loanId=' + encodeURIComponent(loanId));
        if (!res.success) { setError(res.message); return; }
        // Only the NEWEST saved row is forwarded to the loan. Editing an older day changes that record only, so no loan check.
        if (afterEdit && editedRowId && res.latest && res.latest._id !== editedRowId) { setRecon(null); setNote('Saved. This is not the latest collection, so only this record was changed and the loan was left alone.'); return; }
        // what the support already skipped for this loan is not offered again until the values change
        const seen = dismissed.current[loanId] ?? new Set();
        const items = res.items.filter((i) => !seen.has(sigOf(i)));
        if (afterEdit && items.length === 0) { setRecon(null); return; }
        setRecon({ ...res, items, afterEdit, picked: Object.fromEntries(items.map((i) => [i.field, i.confidence === 'high'])) });
    }
    const sigOf = (i) => `${i.field}:${i.current ?? ''}:${i.suggested}`;
    function skipRecon() {
        if (recon && loan) { const set = (dismissed.current[loan._id] ??= new Set()); recon.items.forEach((i) => set.add(sigOf(i))); }
        setRecon(null);
    }
    // Analyze > Repair: open the right editor with the proposed values filled in (nothing is saved yet)
    function startRepair({ entity, id, draft, reason, fix }) {
        setPrefill({ entity, draft, reason, auto: Object.keys(draft), fix });
        // opening the editor for the tab / row that is already current changes nothing loadTab depends on, so reload it explicitly
        if (entity === tab && (entity !== 'cashCollections' || rowId === id)) setReloadTick((n) => n + 1);
        setTab(entity); setRows([]); setLoaded(null); setError(null);
        setRowId(entity === 'cashCollections' ? id : null);
    }
    function applyToLoan() {
        const draft = Object.fromEntries(recon.items.filter((i) => recon.picked[i.field]).map((i) => [i.field, i.suggested]));
        if (!Object.keys(draft).length) return;
        setPrefill({ entity: 'loans', draft, auto: Object.keys(draft), fix: { source: 'loan-sync', fields: Object.fromEntries(Object.entries(draft).map(([f, v]) => [f, { rule: `loans.${f}.loan-sync`, suggested: v }])) }, reason: `Sync loan with its cash collection rows after a support correction (latest row ${String(recon.latest?.dateAdded ?? '').slice(0, 10)}).` });
        setRecon(null);
        changeTab('loans');
    }

    // previous / next client of the list the support came from; stays on the same tab so a whole group can be walked through
    const qIndex = queue ? queue.entries.findIndex((e) => (e.loanId && loan ? e.loanId === loan._id : false) || (client && e.clientId === client._id)) : -1;
    const goQueue = (delta) => {
        if (!queue || qIndex < 0) return;
        let i = qIndex + delta;
        while (queue.entries[i] && queue.entries[i].clientId === client?._id) i += delta; // skip the same client's other loans
        const e = queue.entries[i];
        if (!e) return;
        if (e.client) pickClient(e.client, true); else pickBrowsedLoan({ clientId: e.clientId, _id: e.loanId }, null, true);
    };
    const pickClient = (c, keepTab = false) => {
        setClient(c); setLoan(c.loans?.[0] ?? null);
        setTab(keepTab && (c.loans?.length || tab === 'client') ? tab : c.loans?.length ? 'loans' : 'client');
        setRowId(null); setRows([]); setLoaded(null); setRecon(null); setPrefill(null); setError(null);
    };
    // A loan picked from the Branch > LO > Group browser: load its client (with every loan) and select that loan.
    const pickBrowsedLoan = async (l, list = null, keepTab = false) => {
        setError(null);
        if (list) setQueue({ entries: list.map((x) => ({ clientId: x.clientId, loanId: x._id, name: x.fullName })) });
        try {
            const res = await fetchWrapper.get(api('search') + '?q=' + encodeURIComponent(l.clientId));
            const c = res?.clients?.find((x) => x._id === l.clientId);
            if (!c) { setError('Could not load this loan\'s client.'); return; }
            pickClient(c, keepTab);
            const chosen = c.loans.find((x) => x._id === l._id);
            if (chosen) setLoan(chosen);
        } catch (e) { setError(e?.message || 'Could not load the client.'); }
    };
    // ---- keep the screen across a browser refresh: client / loan / tab / row live in the URL ----
    useEffect(() => {
        if (!router.isReady) return;
        const { client: cid, loan: lid, tab: t, row, mode: m } = router.query;
        if (m === 'client' || m === 'browse') setMode(m);
        if (!cid) { setRestoring(false); return; }
        (async () => {
            try {
                const res = await fetchWrapper.get(api('search') + '?q=' + encodeURIComponent(String(cid)));
                const c = res?.clients?.find((x) => x._id === cid);
                if (c) {
                    setClient(c);
                    setLoan(c.loans.find((l) => l._id === lid) ?? c.loans[0] ?? null);
                    if (TABS.some((x) => x.key === t)) setTab(t);
                    if (row) setRowId(String(row));
                }
            } finally { setRestoring(false); }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [router.isReady]);

    useEffect(() => {
        if (!router.isReady || restoring) return;
        const query = {};
        if (mode !== 'browse') query.mode = mode;
        if (client) { query.client = client._id; if (loan) query.loan = loan._id; query.tab = tab; if (rowId) query.row = rowId; }
        // history.replaceState, not router.replace: a Next route change fires the app's global route-loading
        // indicator and remounts the page on every keystroke-sized state change (that was the endless spinner / flicker).
        const qs = new URLSearchParams(query).toString();
        const url = window.location.pathname + (qs ? `?${qs}` : '');
        if (url !== window.location.pathname + window.location.search) window.history.replaceState(window.history.state, '', url);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [client, loan, tab, rowId, mode, restoring]);

    const changeTab = (t) => { setNote(null); if (t === tab) setReloadTick((n) => n + 1); if (prefill && prefill.entity !== t) setPrefill(null); if (t !== 'loans' || !prefill) setRecon(null); setTab(t); setRowId(null); setRows([]); setLoaded(null); setError(null); };

    if (currentUser && !canUseSupportEditor(currentUser)) return null;

    const resetClient = () => { setClient(null); setLoan(null); setLoaded(null); setRecon(null); setRows([]); setRowId(null); };
    const isRowTab = ROW_TABS.includes(tab);
    const dayOf = (r) => String(r?.dateAdded ?? r?.inserted_date ?? r?.date_added ?? '').slice(0, 10);
    const navIdx = navRows && rowId ? navRows.findIndex((r) => r._id === rowId) : -1;
    const older = navIdx >= 0 ? navRows[navIdx + 1] : null;
    const newer = navIdx > 0 ? navRows[navIdx - 1] : null;
    const goRow = (r) => { if (!r) return; setNote(null); setNavMsg(null); setLoaded(null); setRowId(r._id); };
    const jumpTo = (d) => { const hit = navRows?.find((r) => dayOf(r) === d); if (hit) goRow(hit); else if (d) setNavMsg(`No row on ${d} for this loan.`); };
    const rowDate = rowId && loaded?.entity === 'cashCollections' ? String(loaded.record?.dateAdded ?? '').slice(0, 10) : '';
    const stat = (label, value) => (
        <div className="rounded-lg bg-gray-50 border border-gray-100 px-3 py-2 min-w-[110px]">
            <p className="text-[11px] uppercase tracking-wide text-gray-500">{label}</p>
            <p className="text-sm font-semibold text-gray-900 tabular-nums">{value}</p>
        </div>
    );

    return (
        <Layout>
            <div className="w-full max-w-[1700px] mx-auto">
                <SupportTabs />
                <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <h1 className="text-2xl font-semibold text-gray-900">Manual Editor</h1>
                        <p className="text-sm text-gray-600">Every correction is validated, applied immediately and recorded: who, what, before / after and why.</p>
                    </div>
                </div>

                {error && <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">{error}</div>}

                {restoring && <Spinner />}

                {!restoring && !client && (
                    <div className="rounded-xl border border-gray-200 bg-white shadow-sm">
                        <div className="flex gap-1 border-b border-gray-200 px-4 pt-3">
                            {[['browse', 'Browse by branch / loan officer'], ['client', 'Find a client']].map(([k, label]) => (
                                <button key={k} onClick={() => setMode(k)}
                                    className={`px-4 py-2 text-sm font-medium -mb-px border-b-2 ${mode === k ? 'border-primary-1 text-primary-2' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>{label}</button>
                            ))}
                        </div>
                        <div className="p-4">
                            {mode === 'browse' ? <>{browseGroupId && <div className="mb-3"><GroupLockBar groupId={browseGroupId} onChange={setLockMine} /></div>}<BrowsePanel onPickLoan={pickBrowsedLoan} onGroupChange={setBrowseGroupId} /></> : (
                                <>
                                    <form onSubmit={search} className="flex gap-2 mb-4">
                                        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Client name or client ID (min. 3 characters)"
                                            className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-primary-1/40 focus:border-primary-1" />
                                        <Btn type="submit" disabled={q.trim().length < 3 || searching}>Search</Btn>
                                    </form>
                                    {searching ? <Spinner /> : clients && (
                                        clients.length === 0 ? <p className="text-sm text-gray-500">No clients found.</p> : (
                                            <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                                                {clients.map((c) => (
                                                    <button key={c._id} onClick={() => { setQueue({ entries: clients.map((x) => ({ clientId: x._id, name: x.fullName, client: x })) }); pickClient(c); }} className="text-left border border-gray-200 rounded-lg p-3 hover:border-primary-1 hover:bg-primary-4/20">
                                                        <span className="block font-medium text-gray-900">{c.fullName}</span>
                                                        <span className="block text-xs text-gray-600">{c.branchName} · {c.groupName} · {c.loans.length} loan(s)</span>
                                                        <span className="block text-[11px] font-mono text-gray-400">{c._id}</span>
                                                    </button>
                                                ))}
                                            </div>
                                        )
                                    )}
                                </>
                            )}
                        </div>
                    </div>
                )}

                {!restoring && client && (
                    <div className="space-y-4">
                        {/* who + which loan */}
                        <div className="rounded-xl border border-gray-200 bg-white shadow-sm p-4">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                                <div>
                                    <p className="text-lg font-semibold text-gray-900">{client.fullName}</p>
                                    <p className="text-sm text-gray-600">{client.branchName} · {client.groupName}</p>
                                    <IdTag label="Client ID" value={client._id} />
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    {queue && qIndex >= 0 && queue.entries.length > 1 && (
                                        <div className="flex items-center gap-1 rounded-lg border border-gray-200 bg-gray-50 px-1 py-1" title={`${queue.entries.length} in this list`}>
                                            <Btn variant="secondary" disabled={qIndex <= 0} onClick={() => goQueue(-1)} title={queue.entries[qIndex - 1]?.name}>‹ Previous</Btn>
                                            <span className="px-2 text-xs text-gray-600 tabular-nums">{qIndex + 1} of {queue.entries.length}</span>
                                            <Btn variant="secondary" disabled={qIndex >= queue.entries.length - 1} onClick={() => goQueue(1)} title={queue.entries[qIndex + 1]?.name}>Next ›</Btn>
                                        </div>
                                    )}
                                    <Btn variant="outline" onClick={() => { setQueue(null); resetClient(); }}>← Back to search</Btn>
                                </div>
                            </div>

                            {client.loans.length > 0 && (
                                <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto] items-end">
                                    <label className="block text-sm">
                                        <span className="text-gray-700 font-medium">Loan</span>
                                        <select value={loan?._id ?? ''} onChange={(e) => { setLoan(client.loans.find((l) => l._id === e.target.value)); setRowId(null); setRows([]); setRecon(null); }}
                                            className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-primary-1/40 focus:border-primary-1">
                                            {client.loans.map((l) => (
                                                <option key={l._id} value={l._id}>
                                                    Cycle {l.loanCycle} · {l.status} · principal {peso(l.principalLoan)} · balance {peso(l.loanBalance)} · {String(l.dateGranted ?? '').slice(0, 10)}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                    {loan && (
                                        <div className="flex flex-col items-start lg:items-end">
                                            <Btn variant="outline" onClick={() => checkLoan(loan._id, false)}>Check balance against payments</Btn>
                                            <span className="mt-1 text-[11px] text-gray-500">Compares this loan's balance, MCBU and CSF with its saved collection rows.</span>
                                        </div>
                                    )}
                                </div>
                            )}

                            {loan && (
                                <div className="mt-4 flex flex-wrap items-center gap-2">
                                    <StatusChip status={loan.status} />
                                    {stat('Principal', peso(loan.principalLoan))}
                                    {stat('Released', peso(loan.amountRelease))}
                                    {stat('Balance', peso(loan.loanBalance))}
                                    {stat('MCBU', peso(loan.mcbu))}
                                    {stat('CSF', peso(loan.csf))}
                                    {stat('Granted', String(loan.dateGranted ?? '').slice(0, 10) || '—')}
                                    <span className="ml-auto"><IdTag label="Loan ID" value={loan._id} /></span>
                                </div>
                            )}
                        </div>

                        {note && <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900 flex justify-between gap-3"><span>{note}</span><button onClick={() => setNote(null)} className="text-blue-700 hover:underline">Dismiss</button></div>}
                        {recon && (
                            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
                            <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-primary-3 bg-white p-5 text-sm shadow-2xl">
                                {recon.afterEdit && recon.items.length > 0 && <p className="mb-2 rounded-lg bg-amber-50 border border-amber-200 p-2 text-amber-900">You edited the latest collection, but the loan no longer matches it. Please review and apply the sync below.</p>}
                                <p className="font-semibold text-primary-2">{recon.afterEdit ? 'Next step: does the loan need updating?' : 'Loan vs. its collection rows'}</p>
                                {recon.items.length === 0 ? (
                                    <p className="mt-1 text-gray-700">The loan already matches its saved collection rows{recon.latest ? ` (latest ${String(recon.latest.dateAdded).slice(0, 10)})` : ''}. Nothing to update.</p>
                                ) : (
                                    <>
                                        <p className="mt-1 text-gray-700">The loan differs from what its saved rows say. Tick what should be updated and review it in the loan editor, or skip.</p>
                                        <div className="mt-2 overflow-x-auto rounded-lg bg-white border border-gray-200">
                                            <table className="w-full text-xs"><thead className="bg-gray-50 text-gray-500 text-left"><tr><th className="p-2 w-8" /><th className="p-2">Field</th><th className="p-2">Loan now</th><th className="p-2">Rows say</th><th className="p-2">Basis</th></tr></thead><tbody>
                                                {recon.items.map((i) => (
                                                    <tr key={i.field} className="border-t border-gray-100">
                                                        <td className="p-2"><input type="checkbox" checked={!!recon.picked[i.field]} onChange={(e) => setRecon((r) => ({ ...r, picked: { ...r.picked, [i.field]: e.target.checked } }))} /></td>
                                                        <td className="p-2 font-medium text-gray-900">{i.field}</td>
                                                        <td className="p-2 text-red-600 line-through tabular-nums">{String(i.current ?? '—')}</td>
                                                        <td className="p-2 text-green-700 font-medium tabular-nums">{String(i.suggested)}</td>
                                                        <td className="p-2 text-gray-600">{i.basis}{i.confidence === 'review' ? ' · verify first' : ''}</td>
                                                    </tr>
                                                ))}
                                            </tbody></table>
                                        </div>
                                        <Btn className="mt-3 mr-2" onClick={applyToLoan}>Review selected in loan editor</Btn>
                                    </>
                                )}
                                <Btn variant="secondary" className="mt-3" onClick={skipRecon}>{recon.items.length ? 'Skip for now' : 'Close'}</Btn>
                            </div>
                            </div>
                        )}

                        {loan && <GroupLockBar groupId={loan.groupId} onChange={setLockMine} />}
                        {loan && <AnalyzePanel key={`${loan._id}:${tab}:${tab === 'cashCollections' ? rowId ?? '' : ''}:${analyzeTick}`} loanId={loan._id} rowId={tab === 'cashCollections' ? rowId : null} locked={lockMine} onRepair={startRepair} onFixed={() => loadTab()} />}
                        {loan && (tab === 'loans' || tab === 'cashCollections') && (
                            <details className="rounded-xl border border-gray-200 bg-white shadow-sm">
                                <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-gray-900">Adjust by an amount (+ / − / set), one loan or the whole group <span className="ml-2 font-normal text-gray-500">several fields at once, with a preview</span></summary>
                                <div className="px-4 pb-4">
                                    <AdjustPanel
                                        key={`${loan._id}:${tab}:${rowId ?? ''}:${rowDate}`}
                                        entity={tab}
                                        locked={lockMine}
                                        onDone={() => { setAnalyzeTick((n) => n + 1); loadTab(); }}
                                        scopes={tab === 'loans'
                                            ? [{ key: 'loan', label: 'This loan', scope: { kind: 'loan', loanId: loan._id } }, { key: 'group', label: `All loans in this group (${client.groupName ?? loan.groupName ?? 'group'})`, scope: { kind: 'group', groupId: loan.groupId }, needsStatus: true }]
                                            : [...(rowId ? [{ key: 'row', label: 'The collection I have open', scope: { kind: 'row', rowId } }] : []),
                                                { key: 'loan-day', label: "This loan's collection on a day", scope: { kind: 'loan', loanId: loan._id }, needsDate: true, defaultDate: rowDate || undefined },
                                                { key: 'group-day', label: `All loans of this group on a day (${client.groupName ?? loan.groupName ?? 'group'})`, scope: { kind: 'group', groupId: loan.groupId }, needsDate: true, defaultDate: rowDate || undefined }]}
                                    />
                                </div>
                            </details>
                        )}

                        {/* editor */}
                        <div className="rounded-xl border border-gray-200 bg-white shadow-sm">
                            <div className="flex gap-1 border-b border-gray-200 px-4 pt-2 overflow-x-auto overflow-y-hidden">
                                {TABS.map((t) => (
                                    <button key={t.key} onClick={() => changeTab(t.key)}
                                        className={`px-4 py-2 text-sm whitespace-nowrap -mb-px border-b-2 ${tab === t.key ? 'border-primary-1 text-primary-2 font-semibold' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>{t.label}</button>
                                ))}
                            </div>
                            <div className="p-4 lg:p-6">
                                {loading ? <Spinner /> : (
                                    <>
                                        {tab === 'cashCollections' && !rowId && loan && <RestoreCollection loanId={loan._id} onRestored={(id) => { setFrom(''); setTo(''); setRowId(id); }} />}
                                        {isRowTab && !rowId && (
                                            <div className="flex flex-wrap items-center gap-2 mb-3 text-sm text-gray-700">
                                                <span className="font-medium">Date</span>
                                                <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="border border-gray-300 rounded-lg px-2 py-1.5 text-gray-900" />
                                                <span>to</span>
                                                <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="border border-gray-300 rounded-lg px-2 py-1.5 text-gray-900" />
                                                {(from || to) && <button onClick={() => { setFrom(''); setTo(''); }} className="text-primary-2 hover:underline">Clear</button>}
                                                <span className="ml-auto text-xs text-gray-500">{from || to ? `${rows.length} row(s) in this range` : `Newest ${rows.length}${hasMore ? '+' : ''} row(s) of this loan`} — pick one to edit</span>
                                            </div>
                                        )}
                                        {isRowTab && !rowId && (
                                            rows.length === 0 ? <p className="text-sm text-gray-500">No rows for this loan{from || to ? ' in this date range' : ''}.</p> : (
                                                <div className="overflow-x-auto border border-gray-200 rounded-lg">
                                                    <table className="w-full text-sm">
                                                        <thead className="bg-gray-50 text-xs text-gray-500"><tr>
                                                            <th className="text-left font-medium p-2.5">Date</th>
                                                            {tab === 'cashCollections' ? (<>
                                                                <th className="text-right font-medium p-2.5">Payment</th><th className="text-right font-medium p-2.5">MCBU col.</th><th className="text-right font-medium p-2.5">MCBU</th><th className="text-right font-medium p-2.5">Balance</th><th className="text-left font-medium p-2.5">Status</th><th className="text-left font-medium p-2.5">Remarks</th>
                                                            </>) : tab === 'unclaimed_amount_transactions' ? (<><th className="text-left font-medium p-2.5">Type</th><th className="text-left font-medium p-2.5">Unclaimed since</th><th className="text-right font-medium p-2.5">MCBU</th><th className="text-right font-medium p-2.5">CSF</th><th className="text-left font-medium p-2.5">Status</th></>) : tab === 'badDebtCollections' ? <th className="text-right font-medium p-2.5">Payment</th> : (<><th className="text-right font-medium p-2.5">MCBU</th><th className="text-right font-medium p-2.5">CSF</th><th className="text-left font-medium p-2.5">Status</th></>)}
                                                            <th className="w-16" />
                                                        </tr></thead>
                                                        <tbody>
                                                            {rows.map((r) => (
                                                                <tr key={r._id} onClick={() => setRowId(r._id)} className="border-t border-gray-100 cursor-pointer hover:bg-primary-4/30 tabular-nums">
                                                                    <td className="p-2.5 whitespace-nowrap font-medium text-gray-900">{moment(r.dateAdded ?? r.inserted_date ?? r.date_added).format('MMM D, YYYY')}{r.draft === true && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800">DRAFT</span>}{tab === 'cashCollections' && loan && r.loanId && r.loanId !== loan._id && <span className="ml-2 rounded bg-violet-100 px-1.5 py-0.5 text-[10px] text-violet-800" title="The payoff-day row: it now belongs to the reloan, and names this loan as its previous loan">RELOAN DAY</span>}</td>
                                                                    {tab === 'cashCollections' ? (<>
                                                                        <td className="p-2.5 text-right text-gray-900">{peso(r.paymentCollection)}</td>
                                                                        <td className="p-2.5 text-right text-gray-700">{peso(r.mcbuCol)}</td>
                                                                        <td className="p-2.5 text-right text-gray-700">{peso(r.mcbu)}</td>
                                                                        <td className="p-2.5 text-right text-gray-700">{peso(r.loanBalance)}</td>
                                                                        <td className="p-2.5"><StatusChip status={r.status} /></td>
                                                                        <td className="p-2.5 text-gray-600 max-w-[16rem] truncate">{remarkText(r.remarks)}</td>
                                                                    </>) : tab === 'unclaimed_amount_transactions' ? (<><td className="p-2.5 capitalize">{r.source_type}</td><td className="p-2.5">{String(r.entry_date ?? '').slice(0, 10) || '—'}</td><td className="p-2.5 text-right">{peso(r.mcbu_amount)}</td><td className="p-2.5 text-right">{peso(r.csf_amount)}</td><td className="p-2.5"><StatusChip status={r.status} /></td></>) : tab === 'badDebtCollections' ? <td className="p-2.5 text-right text-gray-900">{peso(r.paymentCollection)}</td> : (<>
                                                                        <td className="p-2.5 text-right">{peso(r.mcbu_withdrawal_amount)}</td><td className="p-2.5 text-right">{peso(r.csf_withdrawal_amount)}</td><td className="p-2.5"><StatusChip status={r.status} /></td>
                                                                    </>)}
                                                                    <td className="p-2.5 text-right text-primary-2 text-xs">Edit →</td>
                                                                </tr>
                                                            ))}
                                                        </tbody>
                                                    </table>
                                                </div>
                                            )
                                        )}
                                        {isRowTab && !rowId && !from && !to && hasMore && (
                                            <div className="mt-3 flex items-center gap-3 text-sm">
                                                <Btn variant="secondary" onClick={() => setRowLimit((n) => Math.min(n + 15, 200))}>Show 15 more</Btn>
                                                <button onClick={() => setRowLimit(200)} className="text-primary-2 hover:underline">Show all (up to 200)</button>
                                                <span className="text-xs text-gray-500">Looking for an older day? Use the date filter above.</span>
                                            </div>
                                        )}
                                        {rowId && <button onClick={() => { setRowId(null); setLoaded(null); }} className="mb-3 text-sm text-primary-2 hover:underline">← Back to the list</button>}
                                        {rowId && isRowTab && navRows && navIdx >= 0 && (
                                            <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm">
                                                <Btn variant="secondary" disabled={!older || editorDirty} onClick={() => goRow(older)} title="The previous collection day of this loan">‹ Older{older ? ` · ${moment(dayOf(older)).format('MMM D')}` : ''}</Btn>
                                                <span className="px-2 tabular-nums text-gray-700">{moment(dayOf(navRows[navIdx])).format('ddd, MMM D, YYYY')} <span className="text-gray-500">· {navIdx + 1} of {navRows.length}</span></span>
                                                <Btn variant="secondary" disabled={!newer || editorDirty} onClick={() => goRow(newer)} title="The next collection day of this loan">{newer ? `${moment(dayOf(newer)).format('MMM D')} · ` : ''}Newer ›</Btn>
                                                <label className="ml-2 flex items-center gap-2 text-gray-700">Jump to <input type="date" value="" onChange={(e) => jumpTo(e.target.value)} disabled={editorDirty} className="border border-gray-300 rounded-lg px-2 py-1 text-gray-900" /></label>
                                                {editorDirty && <span className="text-xs text-amber-800">You have unsaved changes: save or discard them to move to another day.</span>}
                                                {navMsg && <span className="text-xs text-red-700">{navMsg}</span>}
                                            </div>
                                        )}
                                        {loaded && loaded.entity === (tab) && (
                                            <RecordEditor key={loaded.record._id} onDirtyChange={setEditorDirty} entity={loaded.entity} record={loaded.record} fields={loaded.fields} onSaved={() => { setAnalyzeTick((n) => n + 1); setPrefill(null); loadTab(); if (tab === 'loans') { setRecon(null); } else if (tab === 'cashCollections' && loan) checkLoan(loan._id, true, loaded.record._id); }}
                                                initialDraft={prefill?.entity === tab ? prefill.draft : undefined} initialReason={prefill?.entity === tab ? prefill.reason : undefined} autoFixed={prefill?.entity === tab ? prefill.auto : undefined} fixMeta={prefill?.entity === tab ? prefill.fix : undefined} />
                                        )}
                                        {tab === 'cashCollections' && rowId && loaded?.entity === 'cashCollections' && loaded.record?.draft !== true && (
                                            <RevertTransaction record={loaded.record} onReverted={() => { setRowId(null); setLoaded(null); loadTab(); }} />
                                        )}
                                        {tab === 'loans' && !loan && <p className="text-sm text-gray-500">This client has no loans.</p>}
                                    </>
                                )}
                            </div>
                        </div>

                        {loan && <div className="rounded-xl border border-gray-200 bg-white shadow-sm px-4 lg:px-6 pb-4"><EditTrail query={{ loanId: loan._id }} title="All support edits on this loan" /></div>}
                    </div>
                )}
            </div>
        </Layout>
    );
};

export default SupportTransactionEditorPage;
