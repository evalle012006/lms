// src/pages/support/other-transactions/index.js
// Edit transactions that are not tied to a loan: fund transfers, client transfers, management transactions.
// Same rules as the Transaction editor: reason required, validated on the server, every save is in the edit trail.
import React, { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { useRouter } from 'next/router';
import moment from 'moment';
import Layout from '@/components/Layout';
import Spinner from '@/components/Spinner';
import SupportTabs from '@/components/support/SupportTabs';
import RecordEditor from '@/components/support/RecordEditor';
import EditTrail from '@/components/support/EditTrail';
import GroupLockBar from '@/components/support/GroupLockBar';
import { Btn, Notice } from '@/components/support/ui';
import { fetchWrapper } from '@/lib/fetch-wrapper';
import { getApiBaseUrl } from '@/lib/constants';
import { canUseSupportEditor } from '@/lib/support-edit-config';

const api = (p) => getApiBaseUrl() + 'support/' + p;
const day = (d) => String(d ?? '').slice(0, 10);
const peso = (n) => Number(n ?? 0).toLocaleString('en-PH', { minimumFractionDigits: 2 });
const inputCls = 'mt-1 w-full border border-gray-300 rounded-lg px-2 py-1.5 text-gray-900';

const KINDS = {
    fund_transfer: {
        label: 'Fund transfers', hint: 'Search by transaction code or account. A transfer shows under both the giving and the receiving branch.',
        cols: [['Date', (r) => day(r.insertedDate)], ['Code', (r) => r.transactionCode], ['From', (r) => r._branchNames?.giverBranchId], ['To', (r) => r._branchNames?.receiverBranchId], ['Amount', (r) => `₱${peso(r.amount)}`], ['Status', (r) => r.status + (r.deleted ? ' (deleted)' : '')]],
    },
    transferClients: {
        label: 'Client transfers', hint: 'Shows transfers out of or into the branch. Changing the client, group or loan officer of a transfer is not allowed here.',
        cols: [['Date', (r) => day(r.dateAdded)], ['Client', (r) => r._clientName ?? r.selectedClientId], ['From', (r) => r._branchNames?.sourceBranchId], ['To', (r) => r._branchNames?.targetBranchId], ['Slot', (r) => `${r.currentSlotNo ?? '—'} → ${r.selectedSlotNo ?? '—'}`], ['Status', (r) => r.status]],
    },
    dcs_transaction_items: {
        label: 'DCS voucher lines', hint: 'The vouchers behind the DCS: EE / ER, Withheld tax, management expenses and other receipts. Search by voucher no. or payee. Changing the category, code or title moves the amount to another DCS line.',
        cols: [['Date', (r) => day(r.transaction_date)], ['Branch', (r) => r._branchNames?.branch_id], ['Voucher', (r) => r.voucher_no], ['Category', (r) => r.category], ['Code', (r) => r.code], ['Account title', (r) => r.account_title], ['Amount', (r) => `₱${peso(r.amount)}`]],
    },
    dcs_beginning_balances: {
        label: 'DCS beginning balance', hint: 'The opening cash of a branch for a day. The DCS carries it into the days after it.',
        cols: [['Date', (r) => day(r.balance_date)], ['Branch', (r) => r._branchNames?.branch_id], ['Beginning balance', (r) => `₱${peso(r.beginning_balance)}`], ['Updated', (r) => day(r.updated_at)]],
    },
    otherIncomeMiscTransactions: {
        label: 'Other income', hint: 'Other income lines of the cashbook / DCS (passbooks, penalties, interest from bank, bad debt, advances).',
        cols: [['Date', (r) => day(r.transactionDate)], ['Branch', (r) => r._branchNames?.branchId], ['Description', (r) => r.description], ['Total', (r) => `₱${peso(['othersAmount', 'interestFromBank', 'ackpNonAgentCsf', 'badDebtCollection', 'motorcycleAdvance', 'salaryAdvance', 'newClientPassbook', 'replacementPassbook', 'staffExcessRemittance', 'penalties'].reduce((t, f) => t + Number(r[f] ?? 0), 0))}`]],
    },
    management_transactions: {
        label: 'Management transactions', hint: 'Lines of the General Ledger Transaction page (/management-transactions). Not the same as the DCS vouchers: the DCS reads the voucher lines instead. The total balance is not recalculated for you.',
        cols: [['Date', (r) => day(r.date_added)], ['Branch', (r) => r._branchNames?.branch_id], ['Type', (r) => r.transaction_type], ['Debit', (r) => `₱${peso(r.debit)}`], ['Credit', (r) => `₱${peso(r.credit)}`], ['Total balance', (r) => `₱${peso(r.total_balance)}`], ['Remarks', (r) => r.remarks]],
    },
};

export default function OtherTransactionsPage() {
    const user = useSelector((s) => s.user.data);
    const router = useRouter();
    const [kind, setKind] = useState('fund_transfer');
    const [branchText, setBranchText] = useState('');
    const [branchId, setBranchId] = useState('');     // set once a branch was found / picked
    const [choose, setChoose] = useState(null);       // several branches matched the typed name
    const [opts, setOpts] = useState(null);           // { los, groups } of the chosen branch
    const [loId, setLoId] = useState('');
    const [groupId, setGroupId] = useState('');
    const [from, setFrom] = useState(moment().subtract(7, 'days').format('YYYY-MM-DD'));
    const [to, setTo] = useState(moment().format('YYYY-MM-DD'));
    const [q, setQ] = useState('');
    const [rows, setRows] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const [loaded, setLoaded] = useState(null);
    const [tick, setTick] = useState(0);
    const editorRef = useRef(null);
    // a row was opened: bring the editor into view (the list can be long, the editor sits below it)
    useEffect(() => { if (loaded?.record?._id) setTimeout(() => editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80); }, [loaded?.record?._id]);

    useEffect(() => { if (user && !canUseSupportEditor(user)) router.replace('/'); }, [user, router]);
    useEffect(() => { setRows(null); setLoaded(null); setError(null); }, [kind]);
    // opened from a case: ?kind=&branch=&date=&case= fills the form and searches
    useEffect(() => {
        if (!router.isReady || !router.query.kind || !KINDS[router.query.kind]) return;
        const { kind: k0, branch, date: d } = router.query;
        setKind(k0); if (branch) setBranchText(String(branch));
        if (d) { setFrom(String(d)); setTo(String(d)); }
        setTimeout(() => document.getElementById('other-search')?.requestSubmit?.(), 150);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [router.isReady]);

    async function search(e) {
        e?.preventDefault(); setBusy(true); setError(null); setLoaded(null);
        try {
            const qs = new URLSearchParams({ entity: kind, from, to, q });
            if (branchId) qs.set('branchId', branchId); else if (branchText.trim()) qs.set('branch', branchText.trim());
            if (loId) qs.set('loId', loId);
            if (groupId) qs.set('groupId', groupId);
            const r = await fetchWrapper.get(api('other-records') + '?' + qs.toString());
            if (!r.success) { setError(r.message); setRows(null); setChoose(null); return; }
            if (r.choose) { setChoose(r.choose); setRows(null); return; }  // pick one of the matching branches first
            setChoose(null); setRows(r.rows);
            if (r.branch && r.branch._id !== branchId) pickBranch(r.branch, false);
        } finally { setBusy(false); }
    }
    async function pickBranch(b, searchNow = true) {
        setBranchId(b._id); setBranchText(`${b.code} ${b.name}`); setChoose(null); setLoId(''); setGroupId(''); setOpts(null);
        const o = await fetchWrapper.get(api('other-records') + `?options=1&branchId=${encodeURIComponent(b._id)}&entity=${kind}`);
        if (o.success) setOpts({ los: o.los, groups: o.groups });
        if (searchNow) setTimeout(() => document.getElementById('other-search')?.requestSubmit?.(), 0);
    }
    const groupsShown = (opts?.groups ?? []).filter((g) => !loId || g.loanOfficerId === loId);
    async function open(row) {
        setBusy(true); setError(null);
        try {
            const r = await fetchWrapper.get(api('record') + `?entity=${kind}&id=${encodeURIComponent(row._id)}`);
            if (!r.success) setError(r.message); else setLoaded(r);
        } finally { setBusy(false); }
    }
    const k = KINDS[kind];

    return (
        <Layout>
            <div className="w-full px-4 lg:px-8 py-4">
                <SupportTabs />
                <h1 className="text-2xl font-semibold tracking-tight text-gray-900">Other transactions</h1>
                <div className="mt-3 flex flex-wrap gap-2">
                    {Object.entries(KINDS).map(([key, v]) => (
                        <button key={key} type="button" onClick={() => setKind(key)} className={`rounded-lg px-4 py-2 text-sm border ${kind === key ? 'bg-primary-1 text-white border-primary-1' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'}`}>{v.label}</button>
                    ))}
                </div>
                <p className="mt-2 text-sm text-gray-600">{k.hint}</p>

                <form id="other-search" onSubmit={search} className="mt-4 rounded-lg border border-gray-200 bg-white p-4 text-sm" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, alignItems: 'end' }}>
                    <label>Branch (code or name)<input value={branchText} placeholder="B023 or Taguig" onChange={(e) => { setBranchText(e.target.value); setBranchId(''); setOpts(null); setLoId(''); setGroupId(''); }} className={inputCls} /></label>
                    {opts && <label>Loan officer<select value={loId} onChange={(e) => { setLoId(e.target.value); setGroupId(''); }} className={inputCls}><option value="">All loan officers</option>{opts.los.map((u) => <option key={u._id} value={u._id}>{`LO${u.loNo} · ${u.lastName ?? ''}, ${u.firstName ?? ''}`}</option>)}</select></label>}
                    {opts && <label>Group<select value={groupId} onChange={(e) => setGroupId(e.target.value)} className={inputCls}><option value="">All groups</option>{groupsShown.map((g) => <option key={g._id} value={g._id}>{g.name}</option>)}</select></label>}
                    <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls} /></label>
                    <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inputCls} /></label>
                    <label>Search (optional)<input value={q} onChange={(e) => setQ(e.target.value)} className={inputCls} /></label>
                    <button type="submit" disabled={busy} className="rounded-lg bg-primary-1 px-5 py-2 text-sm font-semibold text-white shadow hover:opacity-90 disabled:opacity-40">{busy ? 'Searching…' : 'Search'}</button>
                </form>
                {choose && (
                    <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
                        <p className="font-medium text-amber-900">More than one branch matches. Pick one:</p>
                        <div className="mt-2 flex flex-wrap gap-2">{choose.map((b) => <button key={b._id} type="button" onClick={() => pickBranch(b)} className="rounded-full border border-amber-300 bg-white px-3 py-1 hover:bg-amber-100">{b.code} · {b.name}</button>)}</div>
                    </div>
                )}
                {opts && (loId || groupId) && kind !== 'transferClients' && <p className="mt-2 text-xs text-gray-500">Loan officer / group only narrows client transfers. Fund transfers and management transactions belong to the branch, so they show for the whole branch.</p>}
                {error && <Notice tone="bad" className="mt-3">{error}</Notice>}

                {rows && (
                    <div className="mt-4 rounded-lg border border-gray-200 bg-white overflow-x-auto">
                        {!rows.length ? <p className="p-4 text-sm text-gray-600">Nothing found. Widen the dates or clear the search.</p> : (
                            <table className="min-w-full text-sm">
                                <thead className="bg-gray-50 text-left text-gray-600"><tr>{k.cols.map(([h]) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}<th /></tr></thead>
                                <tbody className="divide-y">
                                    {rows.map((r) => (
                                        <tr key={r._id} className={loaded?.record?._id === r._id ? 'bg-teal-50' : ''}>
                                            {k.cols.map(([h, fn]) => <td key={h} className="px-3 py-2">{fn(r) ?? '—'}</td>)}
                                            <td className="px-3 py-2 text-right"><Btn variant="secondary" onClick={() => open(r)} disabled={busy}>Edit</Btn></td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )}
                    </div>
                )}

                {busy && !rows && <div className="mt-4"><Spinner /></div>}
                {loaded && (
                    <div ref={editorRef} className="mt-4 scroll-mt-4" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 520px), 1fr))', gap: 16, alignItems: 'start' }}>
                        <div className="rounded-lg border border-gray-200 bg-white p-4">
                            {[...new Set([loaded.record.sourceGroupId, loaded.record.targetGroupId].filter(Boolean))].map((g) => <div key={g} className="mb-3"><GroupLockBar groupId={g} /></div>)}
                            {!loaded.record.sourceGroupId && !loaded.record.targetGroupId && <p className="mb-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-600">This record belongs to a branch, not to a group, so there is no group lock. The edit trail still records every change.</p>}
                            <RecordEditor key={loaded.record._id + tick} entity={loaded.entity} record={loaded.record} fields={loaded.fields} onSaved={() => { setTick((n) => n + 1); open(loaded.record); }} />
                        </div>
                        <div className="rounded-lg border border-gray-200 bg-white p-4"><EditTrail query={{ entity: loaded.entity, id: loaded.record._id }} refreshKey={tick} title="Edits made to this transaction" /></div>
                    </div>
                )}
            </div>
        </Layout>
    );
}
