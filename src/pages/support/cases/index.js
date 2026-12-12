// src/pages/support/cases/index.js
// Case page: paste the report -> confirm the details -> find the client -> fix the row -> case is logged.
import React, { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { useRouter } from 'next/router';
import Layout from '@/components/Layout';
import Spinner from '@/components/Spinner';
import SupportTabs from '@/components/support/SupportTabs';
import GroupLockBar from '@/components/support/GroupLockBar';
import RevertTransaction from '@/components/support/RevertTransaction';
import { Btn } from '@/components/support/ui';
import { fetchWrapper } from '@/lib/fetch-wrapper';
import { getApiBaseUrl } from '@/lib/constants';
import { canUseSupportEditor } from '@/lib/support-edit-config';
import moment from 'moment';
import { CONCERN_TYPES, HANDLED, NOT_HANDLED_MESSAGE, normBranchCode } from '@/lib/support-case-parser';

const api = (p) => getApiBaseUrl() + 'support/' + p;
const day = (d) => String(d ?? '').slice(0, 10);
const peso = (n) => Number(n ?? 0).toLocaleString('en-PH', { minimumFractionDigits: 2 });
const inputCls = 'mt-1 w-full border border-gray-300 rounded-lg px-2 py-1.5 text-gray-900';
const today = () => moment().format('YYYY-MM-DD');
const EMPTY = () => ({ branchCode: '', lo: '', group: '', slot: '', client: '', date: today(), concern: 'other', reportedBy: '' });

// what each guided action changes, in plain words
const ACTIONS = {
    'csf-in': { title: 'Set CSF In to 0', fields: [['csfIn', 'CSF In (should be)']], preset: { csfIn: 0 } },
    'mcbu-interest': { title: 'Correct the MCBU interest', fields: [['mcbuInterest', 'MCBU interest that day'], ['mcbu', 'MCBU balance after that day']] },
    mcbu: { title: 'Correct the MCBU', fields: [['mcbuCol', 'MCBU collected that day'], ['mcbu', 'MCBU balance after that day']] },
    'csf-adjust': { title: 'Adjust the CSF', fields: [['csfCollection', 'CSF collected that day'], ['csf', 'CSF balance after that day']] },
};

export default function CasesPage() {
    const user = useSelector((s) => s.user.data);
    const router = useRouter();
    const [report, setReport] = useState('');
    const [f, setF] = useState(EMPTY);
    const [step, setStep] = useState('enter'); // enter | pick | fix
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const [loans, setLoans] = useState([]);
    const [loan, setLoan] = useState(null);
    const [caseId, setCaseId] = useState(null);
    const [recent, setRecent] = useState([]);
    const [items, setItems] = useState(null); // several clients in one report: [{ lo, group, slot, client, concern, targets, note, done }]
    const [itemIdx, setItemIdx] = useState(null);
    const [targets, setTargets] = useState(null);
    const [groupRows, setGroupRows] = useState(null); // result of "check the whole group"
    const [read, setRead] = useState(false); // the report was read and the boxes filled

    useEffect(() => { if (user && !canUseSupportEditor(user)) router.replace('/'); }, [user, router]);
    const loadRecent = async () => { try { const r = await fetchWrapper.get(api('cases') + '?list=open'); if (r.success) setRecent(r.cases); } catch (e) { /* list is optional */ } };
    useEffect(() => { loadRecent(); }, []);
    const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));

    async function readReport(text = report) {
        if (!String(text).trim()) return;
        setBusy(true); setError(null); setRead(false);
        try {
            const r = await fetchWrapper.get(api('cases') + '?parse=' + encodeURIComponent(text));
            if (!r.success) return;
            const p = r.report;
            setItems(p.items.map((it) => ({ ...it, done: false })));
            const first = p.items[0];
            if (first) applyItem(first, p);
            setItemIdx(p.items.length ? 0 : null); setRead(true); setGroupRows(null);
        } finally { setBusy(false); }
    }
    // several clients in one report: work on one at a time, the others stay in the list
    // every item carries its own branch / date / reporter (several reports can be pasted together)
    function applyItem(it, fallback = {}) {
        setTargets(it.targets ?? null); setGroupRows(null);
        setF((prev) => ({ ...prev, branchCode: it.branchCode || fallback.branchCode || prev.branchCode, date: it.date || fallback.date || today(), reportedBy: it.reportedBy || fallback.reportedBy || '',
            lo: it.lo || '', group: it.group || '', slot: it.slot || '', client: it.client || '', concern: it.concern || prev.concern }));
    }
    function pickItem(i) { setItemIdx(i); setError(null); applyItem(items[i]); }
    async function checkGroup() {
        setBusy(true); setError(null); setGroupRows(null);
        try {
            const qs = new URLSearchParams({ groupcheck: '1', branchCode: normBranchCode(f.branchCode), lo: f.lo, group: f.group, date: f.date });
            const r = await fetchWrapper.get(api('cases') + '?' + qs.toString());
            if (!r.success) setError(r.message); else setGroupRows(r);
        } finally { setBusy(false); }
    }
    // a row from the group check becomes the client to fix
    function fixRow(row) {
        setF((p) => ({ ...p, slot: String(row.slotNo ?? ''), client: row.fullName }));
        choose({ _id: row.loanId, clientId: row.clientId, groupId: row.groupId, fullName: row.fullName, groupName: row.groupName, slotNo: row.slotNo }, { slot: String(row.slotNo ?? ''), client: row.fullName });
    }

    async function find() {
        setBusy(true); setError(null);
        try {
            const qs = new URLSearchParams({ find: '1', branchCode: normBranchCode(f.branchCode), lo: f.lo, group: f.group, slot: f.slot, client: f.client });
            const r = await fetchWrapper.get(api('cases') + '?' + qs.toString());
            if (!r.success) { setError(r.message); return; }
            if (!r.loans.length) { setError('No client matched. Check the slot / name, or clear a field and try again.'); return; }
            setLoans(r.loans); setStep('pick');
        } finally { setBusy(false); }
    }

    // the case is opened when a client is chosen (so every edit has a reference)
    async function choose(l, over = {}) {
        setBusy(true); setError(null);
        try {
            const r = await fetchWrapper.post(api('cases'), { ...f, ...over, branchCode: normBranchCode(f.branchCode), reportText: report, clientId: l.clientId, loanId: l._id, branchName: '' });
            if (!r.success) { setError(r.message || 'Could not open the case.'); return; }
            setCaseId(r.caseId); setLoan(l); setStep('fix');
        } finally { setBusy(false); }
    }

    async function openNotHandled() {
        setBusy(true); setError(null);
        try {
            const r = await fetchWrapper.post(api('cases'), { ...f, branchCode: normBranchCode(f.branchCode), reportText: report });
            if (!r.success) setError(r.message); else { setCaseId(r.caseId); setStep('done-unhandled'); loadRecent(); }
        } finally { setBusy(false); }
    }

    const reset = (finished) => {
        setLoan(null); setCaseId(null); setError(null); setStep('enter'); loadRecent();
        if (items && itemIdx != null) {
            const next = items.map((it, i) => (i === itemIdx && finished === true ? { ...it, done: true } : it));
            setItems(next);
            const nx = next.findIndex((it) => !it.done);
            if (nx >= 0) { setItemIdx(nx); applyItem(next[nx]); return; }
        }
        setItems(null); setItemIdx(null); setTargets(null); setReport(''); setF(EMPTY());
    };
    const handled = HANDLED.includes(f.concern);

    return (
        <Layout>
            <div className="mx-auto max-w-5xl px-4 py-4">
                <SupportTabs />
                <h1 className="text-xl font-semibold text-gray-900">Fix a reported case</h1>

                {step === 'enter' && (
                    <div className="mt-4 space-y-4">
                        <div className="rounded-lg border border-gray-200 bg-white p-4">
                            <p className="text-sm font-semibold text-gray-900"><span className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary-1 text-white text-xs">1</span>Paste the report</p>
                            <textarea value={report} onChange={(e) => { setReport(e.target.value); setRead(false); }}
                                onPaste={(e) => { const t = e.clipboardData?.getData('text'); if (t) setTimeout(() => readReport(t), 0); }}
                                rows={7} placeholder={'Paste the full message from the branch here.\n\nExample:\nB023 Lamitan\nLMS Concern: CSF IN shows 15 but should be 0\nLO11 · Group: Magenta · SL# 5 · Name: Juan Dela Cruz'}
                                className="mt-2 w-full border-2 border-dashed border-gray-300 rounded-lg px-3 py-2 text-gray-900 focus:border-primary-1 focus:outline-none" />
                            <div className="mt-3 flex flex-wrap items-center gap-3">
                                <button type="button" onClick={() => readReport()} disabled={busy || !report.trim()}
                                    className="rounded-lg bg-primary-1 px-5 py-2.5 text-sm font-semibold text-white shadow hover:opacity-90 disabled:opacity-40">
                                    {busy ? 'Reading…' : 'Read the report'}
                                </button>
                                {read ? <span className="text-sm text-green-700">✓ Read. The boxes below are filled in. Check them before continuing.</span>
                                    : <span className="text-sm text-gray-500">Pasting fills the boxes below automatically. Or skip this and type the details yourself.</span>}
                            </div>
                        </div>
                        {items && items.length > 1 && (
                            <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm">
                                <p className="font-medium text-gray-800">{items.length} clients in this report. Work on them one at a time:</p>
                                <ul className="mt-2 space-y-1">
                                    {items.map((it, i) => (
                                        <li key={i} className="flex items-center justify-between gap-2">
                                            <span className={it.done ? 'text-gray-400 line-through' : ''}>{it.branchCode} · {it.lo} · {it.group || '—'} · Slot {it.slot || '—'} · {it.client || 'name not given'} · {CONCERN_TYPES[it.concern] ?? it.concern}{it.note ? ` — ${it.note}` : ''}</span>
                                            {it.done ? <span className="text-green-700">Done</span> : <Btn variant={i === itemIdx ? 'primary' : 'secondary'} onClick={() => pickItem(i)}>{i === itemIdx ? 'Selected' : 'Select'}</Btn>}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}
                        <div className="rounded-lg border border-gray-200 bg-white p-4">
                            <p className="text-sm font-semibold text-gray-900"><span className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary-1 text-white text-xs">2</span>Check the details</p>
                            <div className="mt-3 text-sm" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                                <label>What is the problem?
                                    <select value={f.concern} onChange={set('concern')} className={inputCls}>
                                        {Object.entries(CONCERN_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                                    </select>
                                </label>
                                <label>Branch code (e.g. B023)<input value={f.branchCode} onChange={set('branchCode')} onBlur={() => setF((p) => ({ ...p, branchCode: normBranchCode(p.branchCode) || p.branchCode }))} className={inputCls} /></label>
                                <label>Loan officer (e.g. LO11)<input value={f.lo} onChange={set('lo')} className={inputCls} /></label>
                                <label>Group<input value={f.group} onChange={set('group')} className={inputCls} /></label>
                                <label>Slot number<input value={f.slot} onChange={set('slot')} className={inputCls} /></label>
                                <label>Client name<input value={f.client} onChange={set('client')} className={inputCls} /></label>
                                <label>Date of the problem<input type="date" value={f.date} onChange={set('date')} className={inputCls} /></label>
                                <label>Reported by (optional)<input value={f.reportedBy} onChange={set('reportedBy')} className={inputCls} /></label>
                            </div>
                        </div>
                        {error && <p className="text-sm text-red-700">{error}</p>}
                        {handled && ['csf-in', 'csf-adjust'].includes(f.concern) && !f.slot && !f.client && f.group && (
                            <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm">
                                <p className="text-gray-800">No client was named. To find who caused it, look at every client of <b>{f.group}</b> that has CSF In on {f.date}.{items?.[itemIdx]?.extra ? <> The report says the extra is <b>₱{items[itemIdx].extra}</b>.</> : null}</p>
                                <Btn className="mt-2" onClick={checkGroup} disabled={busy || !f.branchCode.trim()}>{busy ? 'Checking…' : 'Check the whole group'}</Btn>
                                {groupRows && (
                                    <div className="mt-3">
                                        <p className="text-gray-800">{groupRows.rows.length ? `${groupRows.rows.length} client(s) with CSF In, total ₱${peso(groupRows.totalCsfIn)} (${groupRows.rowsOnDay} rows saved on that day).` : `No row with CSF In was found on that day (${groupRows.rowsOnDay} rows saved).`}</p>
                                        <ul className="mt-2 divide-y">
                                            {groupRows.rows.map((r) => (
                                                <li key={r._id} className="py-1.5 flex items-center justify-between gap-2">
                                                    <span>Slot {r.slotNo} · <b>{r.fullName}</b> · CSF In ₱{peso(r.csfIn)} · CSF collected ₱{peso(r.csfCollection)}</span>
                                                    <Btn variant="secondary" onClick={() => fixRow(r)} disabled={busy}>Fix this client</Btn>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                )}
                            </div>
                        )}
                        {handled ? (
                            <button type="button" onClick={find} disabled={busy || !f.branchCode.trim()} className="rounded-lg bg-primary-1 px-5 py-2.5 text-sm font-semibold text-white shadow hover:opacity-90 disabled:opacity-40">{busy ? 'Searching…' : '3. Find the client'}</button>
                        ) : (
                            <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                                <p>{NOT_HANDLED_MESSAGE[f.concern] ?? NOT_HANDLED_MESSAGE.other}</p>
                                <Btn className="mt-3" variant="secondary" onClick={openNotHandled} disabled={busy || !f.branchCode.trim()}>Log this case for the developers</Btn>
                            </div>
                        )}
                        {recent.length > 0 && (
                            <div className="rounded-lg border border-gray-200 bg-white p-4 text-sm">
                                <p className="font-medium text-gray-800">Open cases</p>
                                <ul className="mt-2 divide-y">
                                    {recent.slice(0, 10).map((c) => (
                                        <li key={c._id} className="py-1.5 flex justify-between gap-2"><span>{c._id} · {c.branch_code} {c.client_name ?? ''} · {CONCERN_TYPES[c.concern_type] ?? c.concern_type}</span><span className="text-gray-500">{day(c.created_at)}</span></li>
                                    ))}
                                </ul>
                            </div>
                        )}
                    </div>
                )}

                {step === 'pick' && (
                    <div className="mt-4 rounded-lg border border-gray-200 bg-white p-4 text-sm">
                        <p className="font-medium text-gray-800">Which client is it?</p>
                        <ul className="mt-2 divide-y">
                            {loans.map((l) => (
                                <li key={l._id} className="py-2 flex items-center justify-between gap-3">
                                    <span><b>{l.fullName}</b> · {l.groupName} · Slot {l.slotNo} · {l.status} · loan balance ₱{peso(l.loanBalance)}</span>
                                    <Btn onClick={() => choose(l)} disabled={busy}>This one</Btn>
                                </li>
                            ))}
                        </ul>
                        {error && <p className="mt-2 text-red-700">{error}</p>}
                        <Btn className="mt-3" variant="secondary" onClick={() => setStep('enter')}>Back</Btn>
                    </div>
                )}

                {step === 'fix' && loan && <FixPanel caseId={caseId} loan={loan} concern={f.concern} date={f.date} onDone={reset} targets={targets} />}

                {step === 'done-unhandled' && (
                    <div className="mt-4 rounded-lg border border-gray-200 bg-white p-4 text-sm">
                        <p>Case <b>{caseId}</b> was logged as "not handled here". Pass the reference to the developer team.</p>
                        <Btn className="mt-3" onClick={() => reset(true)}>{items && items.some((it, i) => !it.done && i !== itemIdx) ? 'Next client in this report' : 'New case'}</Btn>
                    </div>
                )}
            </div>
        </Layout>
    );
}

// pick the day, fill the new value(s), reason -> lock the group, save, release
function FixPanel({ caseId, loan, concern, date, onDone, targets }) {
    const [rows, setRows] = useState(null);
    const [rowId, setRowId] = useState(null);
    const [vals, setVals] = useState({});
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState(null);
    const [warn, setWarn] = useState(null);
    const [saved, setSaved] = useState(false);
    const action = ACTIONS[concern];

    useEffect(() => {
        (async () => {
            const r = await fetchWrapper.get(api('record') + `?entity=cashCollections&loanId=${encodeURIComponent(loan._id)}&limit=30`);
            if (!r.success) { setMsg(r.message); setRows([]); return; }
            setRows(r.rows);
            const hit = date ? r.rows.find((x) => day(x.dateAdded) === date) : null;
            setRowId((hit ?? r.rows[0])?._id ?? null);
        })();
    }, [loan._id, date]);

    const row = rows?.find((x) => x._id === rowId);
    useEffect(() => { // start from the action's preset, else the current values
        if (!row || !action) return;
        setVals(Object.fromEntries(action.fields.map(([k]) => [k, action.preset?.[k] ?? targets?.[k]?.right ?? row[k] ?? 0])));
        setWarn(null); setMsg(null);
    }, [rowId, concern]); // eslint-disable-line react-hooks/exhaustive-deps

    async function save(ack = false) {
        setBusy(true); setMsg(null);
        try {
            const lock = await fetchWrapper.post(api('lock'), { groupId: loan.groupId, action: 'acquire', reason: caseId });
            if (!lock.success) { setMsg(lock.message || 'Could not lock the group. Someone else may be repairing it.'); return; }
            const changes = Object.fromEntries(Object.entries(vals).filter(([k, v]) => Number(v) !== Number(row[k] ?? 0)).map(([k, v]) => [k, Number(v)]));
            if (!Object.keys(changes).length) { setMsg('Nothing is different from what is saved now.'); return; }
            const expected = Object.fromEntries(Object.keys(changes).map((k) => [k, row[k] ?? null]));
            const res = await fetchWrapper.post(api('update'), { entity: 'cashCollections', id: row._id, changes, expected, reason: `${caseId}: ${reason.trim()}`, ticketRef: caseId, acknowledgeWarnings: ack });
            if (res.needsAcknowledgement) { setWarn(res.warnings); return; }
            if (!res.success) { setMsg([res.message, ...(res.errors ?? [])].filter(Boolean).join(' ')); return; }
            await fetchWrapper.post(api('cases'), { id: caseId, status: 'done', note: reason.trim() });
            setSaved(true);
        } catch (e) { setMsg(e?.message || 'Save failed.'); } finally {
            try { await fetchWrapper.post(api('lock'), { groupId: loan.groupId, action: 'release' }); } catch (e) { /* lock expires by itself */ }
            setBusy(false);
        }
    }

    if (!rows) return <div className="mt-6"><Spinner /></div>;
    if (saved) return (
        <div className="mt-4 rounded-lg border border-green-300 bg-green-50 p-4 text-sm text-green-900">
            <p>Saved. Case <b>{caseId}</b> is marked done and every change is in the edit trail under that reference.</p>
            <Btn className="mt-3" onClick={() => onDone(true)}>Continue</Btn>
        </div>
    );
    return (
        <div className="mt-4 rounded-lg border border-gray-200 bg-white p-4 text-sm">
            <p className="text-gray-800"><b>{loan.fullName}</b> · {loan.groupName} · Slot {loan.slotNo} · Case <b>{caseId}</b></p>
            <label className="block mt-3">Which day?
                <select value={rowId ?? ''} onChange={(e) => setRowId(e.target.value)} className={inputCls}>
                    {rows.map((x) => <option key={x._id} value={x._id}>{day(x.dateAdded)} · paid ₱{peso(x.paymentCollection)} · MCBU ₱{peso(x.mcbuCol)} · CSF in ₱{peso(x.csfIn)}</option>)}
                </select>
            </label>
            {action && row && (
                <>
                    <p className="mt-4 font-medium text-gray-800">{action.title}</p>
                    <div className="mt-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
                        {action.fields.map(([k, label]) => (
                            <label key={k}>{label} <span className="text-gray-500">(now ₱{peso(row[k])})</span>
                                <input type="number" step="0.01" value={vals[k] ?? ''} onChange={(e) => setVals((p) => ({ ...p, [k]: e.target.value }))} className={inputCls} />
                            </label>
                        ))}
                    </div>
                    <label className="block mt-3">What was wrong? (min 10 characters)
                        <input value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} />
                    </label>
                    {warn && <ul className="mt-2 text-amber-800 list-disc pl-5">{warn.map((w, i) => <li key={i}>{typeof w === 'string' ? w : w.message}</li>)}</ul>}
                    {msg && <p className="mt-2 text-red-700">{msg}</p>}
                    <div className="mt-3 flex gap-2">
                        <Btn onClick={() => save(!!warn)} disabled={busy || reason.trim().length < 10}>{busy ? 'Saving…' : warn ? 'Save anyway' : 'Save'}</Btn>
                        <Btn variant="secondary" onClick={() => onDone(false)}>Cancel</Btn>
                    </div>
                </>
            )}
            {concern === 'revert-offset' && row && (
                <>
                    <div className="mt-4"><GroupLockBar groupId={loan.groupId} /></div>
                    <p className="mt-2 text-gray-700">Lock the group first, then revert. This reverts the selected day. It only works on the client's latest saved row.</p>
                    <RevertTransaction record={row} caseId={caseId} onReverted={async () => { await fetchWrapper.post(api('cases'), { id: caseId, status: 'done', note: 'Reverted' }); setSaved(true); }} />
                </>
            )}
            {!action && concern !== 'revert-offset' && <p className="mt-3 text-gray-600">Nothing to do for this concern here.</p>}
        </div>
    );
}
