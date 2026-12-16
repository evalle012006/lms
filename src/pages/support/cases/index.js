// src/pages/support/cases/index.js
// Case page: paste the report -> confirm the details -> find the client -> fix the row -> case is logged.
import React, { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { useRouter } from 'next/router';
import Layout from '@/components/Layout';
import Spinner from '@/components/Spinner';
import { buildReply } from '@/lib/support-case-reply';
import SupportTabs from '@/components/support/SupportTabs';
import GroupLockBar from '@/components/support/GroupLockBar';
import AnalyzePanel from '@/components/support/AnalyzePanel';
import RevertTransaction from '@/components/support/RevertTransaction';
import Link from 'next/link';
import { Btn, Notice } from '@/components/support/ui';
import { fetchWrapper } from '@/lib/fetch-wrapper';
import { getApiBaseUrl } from '@/lib/constants';
import { canUseSupportEditor, ENTITIES } from '@/lib/support-edit-config';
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
    'mcbu-return': { title: 'Put the MCBU return amount back', fields: [['mcbuReturnAmt', 'MCBU returned that day']] },
    'active-loan': { title: 'Put the active loan back', fields: [['activeLoan', 'Active loan after that day']] },
    custom: { title: 'Change the fields you choose', fields: [], custom: true },
    'csf-adjust': { title: 'Adjust the CSF', fields: [['csfCollection', 'CSF collected that day'], ['csf', 'CSF balance after that day']] },
};

// plain names for values a report may carry; used when a report gives a value the guided action did not list
const FIELD_LABEL = { mcbu: 'MCBU balance after that day', csf: 'CSF balance after that day', csfCollection: 'CSF collected that day', csfIn: 'CSF In', mcbuInterest: 'MCBU interest that day', mcbuReturnAmt: 'MCBU returned that day', activeLoan: 'Active loan after that day', loanBalance: 'Loan balance after that day' };

// short guide shown next to the form: what the problem usually is, what to check, what the page changes
const GUIDE = {
    'claimed-date': ['The Claimed list shows the day a transaction was claimed. The branch claimed it late (or on the wrong day) and wants the list to show the day the amount really became unclaimed.', 'Find the client\'s record by loan id or client id. Check that it is claimed, and that the new day is not before the day the amount became unclaimed. The ✅/❌ dates in the report are only hints.', 'Changes only the claimed date/time of that one record (the time of day is kept). Amounts, balances and the saved DCS are not touched.'],
    slots: ['The branch needs more slot numbers in a group (more clients than the group allows).', 'Check the group and the last slot number the branch asks for. Slots are only added, never removed.', 'Raises the group capacity, opens the new slot numbers, keeps the free slots it already had and sets the group to available.'],
    reopen: ['The branch closed the day (or the LO closed it) and still needs to add or change transactions.', 'Make sure the date is the day that was closed and the group is the one the branch means.', 'Sets the closed rows of that group on that day back to pending, the same as the LO "open" button.'],
    'csf-in': ['CSF In shows an amount when it should not (CSF turned off, no group leader, or MCBU rule).', 'Check the group: is CSF on? who is the group leader? If the whole group has an extra amount, use "Check the whole group".', 'Sets CSF In on the chosen day to 0 (you can type another value).'],
    mcbu: ['The MCBU balance or the amount collected that day is different from the branch\'s manual record.', 'Compare the figures in the report with the "now" figure shown. The ✅ / ❎ marks are only a hint: some reports name only what is wrong, or have no marks at all. Pick the day the report is about and confirm the right amount with the branch if it is not clear.', 'Changes the MCBU collected and the MCBU balance after that day. Later days are NOT recalculated: check the next day too.'],
    'mcbu-interest': ['MCBU interest is missing, too high, or ran for a client who should not get it (offset).', 'Look at the MCBU interest on the day and the MCBU balance after it.', 'Changes MCBU interest and MCBU balance on that day only.'],
    'csf-adjust': ['The CSF collected or the CSF balance is wrong.', 'A figure in the report may be the balance or the amount collected, and the marks are not always reliable. Check "now" before saving.', 'Changes CSF collected and CSF balance after that day.'],
    'loan-fees': ['A loan release fee (admission, LRF, CBHB, AD HOS, passbook, picture) is missing or wrong in the LOR or the DCS.', 'The LOR and the DCS read the fees from the loan\'s release-day row, not from the loan. The panel compares the loan, the row and the fee rules.', 'Copies the loan\'s fees onto the release-day row (most common), or sets the loan\'s fees to the rules after you check them.'],
    'revert-offset': ['The client was offset by mistake, or the offset has to be undone.', 'Only the latest saved row can be reverted. Lock the group first.', 'Restores the loan to how it was before that row and deletes the row.'],
    'mcbu-return': ['The MCBU return amount did not show.', 'The amount in the report is the value that should be saved on the day.', 'Changes the MCBU returned on that day.'],
    'active-loan': ['The active loan shows 0 or the wrong amount.', 'The amount in the report is what the row should show after that day.', 'Changes Active loan after that day. Check the loan balance too.'],
    custom: ['Use this when the report does not fit the other types.', 'Choose each field you want to change. The usual checks still apply and anything unusual shows a warning.', 'Changes only the fields you choose, on the day you choose.'],
    lock: ['The LO cannot close the day. The close button refuses when a group has no saved transaction that day or still has draft rows.', 'Press "Check" below: it lists every group of the LO and the one that blocks the closing.', 'Nothing is changed here. Tell the branch which group to fix; log the case if the data looks fine.'],
    'branch-money': ['Branch money and report problems (beginning balance, EE/ER, Wtax, totals, BBC) are not client rows.', 'Pass the reference to the developers.', 'Nothing is changed here. The case is logged.'],
};
const coerce = (def, v) => (def?.type === 'money' || def?.type === 'int' ? Number(v) : def?.type === 'bool' ? v === true || v === 'true' : v);
const sameVal = (def, a, b) => (def?.type === 'money' || def?.type === 'int' ? Number(a ?? 0) === Number(b ?? 0) : def?.type === 'bool' ? !!a === !!b : String(a ?? '') === String(b ?? ''));
const CUSTOM_FIELDS = Object.entries(ENTITIES.cashCollections.fields).filter(([, d]) => !d.hidden && ['money', 'int', 'bool', 'date', 'text'].includes(d.type));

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
    const loadRecent = async () => { try { const r = await fetchWrapper.get(api('cases') + '?list=active'); if (r.success) setRecent(r.cases); } catch (e) { /* list is optional */ } };
    const [showOpen, setShowOpen] = useState(false);
    const [findNote, setFindNote] = useState(null);
    const [view, setView] = useState('fix');          // 'fix' | 'stats'
    const [dupe, setDupe] = useState(null);            // a case that looks like one already logged: { matches, l?, over?, group? }
    const [recentCases, setRecentCases] = useState([]); // the same problem reported in the last two weeks (a repeat, not a block)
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
            setLoans(r.loans); setFindNote(r.note || null); setStep('pick');
        } finally { setBusy(false); }
    }

    // the case is opened when a client is chosen (so every edit has a reference)
    async function choose(l, over = {}, force = false) {
        setBusy(true); setError(null); setDupe(null);
        try {
            if (resume) { setCaseId(resume); setLoan(l); setStep('fix'); return; }
            const r = await fetchWrapper.post(api('cases'), { ...f, ...over, branchCode: normBranchCode(f.branchCode), reportText: report, clientId: l.clientId, loanId: l._id, branchName: '', force });
            if (r.duplicate) { setDupe({ matches: r.matches, l, over }); return; }
            if (!r.success) { setError(r.message || 'Could not open the case.'); return; }
            setRecentCases(r.recent ?? []);
            setCaseId(r.caseId); setLoan(l); setStep('fix');
        } finally { setBusy(false); }
    }

    // slots / reopen are about the group, not one client: find the group, open the case, show the group panel
    async function findGroup(force = false) {
        setBusy(true); setError(null); setDupe(null);
        try {
            const qs = new URLSearchParams({ groupcheck: '1', branchCode: normBranchCode(f.branchCode), lo: f.lo, group: f.group, date: f.date });
            const r = await fetchWrapper.get(api('cases') + '?' + qs.toString());
            if (!r.success) { setError(r.message); return; }
            const c = resume ? { success: true, caseId: resume } : await fetchWrapper.post(api('cases'), { ...f, slot: '', client: '', branchCode: normBranchCode(f.branchCode), reportText: report, branchName: '', force });
            if (c.duplicate) { setDupe({ matches: c.matches, group: r.group }); return; }
            if (!c.success) { setError(c.message || 'Could not open the case.'); return; }
            setCaseId(c.caseId); setGrp(r.group); setStep('group-fix');
        } finally { setBusy(false); }
    }

    // "cannot lock / submit": show which group blocks the LO's closing (read-only)
    async function checkDay() {
        setBusy(true); setError(null); setDayCheck(null);
        try {
            const qs = new URLSearchParams({ daycheck: '1', branchCode: normBranchCode(f.branchCode), lo: f.lo, date: f.date });
            const r = await fetchWrapper.get(api('cases') + '?' + qs.toString());
            if (!r.success) setError(r.message); else setDayCheck(r);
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
        if (finished === false && caseId) { fetchWrapper.post(api('cases'), { id: caseId, status: 'cancelled', note: 'Cancelled before anything was changed.' }).catch(() => {}); }
        setResume(null);
        setLoan(null); setCaseId(null); setError(null); setDupe(null); setRecentCases([]); setStep('enter'); loadRecent();
        if (items && itemIdx != null) {
            const next = items.map((it, i) => (i === itemIdx && finished === true ? { ...it, done: true } : it));
            setItems(next);
            const nx = next.findIndex((it) => !it.done);
            if (nx >= 0) { setItemIdx(nx); applyItem(next[nx]); return; }
        }
        setItems(null); setItemIdx(null); setTargets(null); setReport(''); setF(EMPTY());
    };
    const handled = HANDLED.includes(f.concern);
    const groupFix = ['slots', 'reopen'].includes(f.concern);
    const [grp, setGrp] = useState(null);
    const [dayCheck, setDayCheck] = useState(null);
    const [resume, setResume] = useState(null); // an open case being continued: its id is reused instead of opening a new one

    return (
        <Layout>
            <div className="w-full px-4 lg:px-8 py-4">
                <SupportTabs />
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h1 className="text-2xl font-semibold tracking-tight text-gray-900">{view === 'stats' ? 'Reported cases: statistics' : 'Fix a reported case'}</h1>
                    <div className="flex gap-1 rounded-lg border border-gray-200 bg-white p-1 text-sm">
                        {[['fix', 'Fix a case'], ['stats', 'Statistics']].map(([k, label]) => <button key={k} onClick={() => setView(k)} className={`rounded-md px-3 py-1.5 font-medium ${view === k ? 'bg-primary-1 text-white' : 'text-gray-700 hover:bg-gray-50'}`}>{label}</button>)}
                    </div>
                </div>
                {view === 'stats' && <CaseStats />}
                <div className={view === 'stats' ? 'hidden' : ''}>
                {dupe && (
                    <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                        <p className="font-semibold">This looks like a case that was already logged.</p>
                        <ul className="mt-2 space-y-1">
                            {dupe.matches.map((m) => (
                                <li key={m._id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-white/70 px-2 py-1.5">
                                    <span><b>{m._id}</b> · {m.status} · {day(m.case_date)} · by {m.created_by_name || '—'} · {m.editCount ? `${m.editCount} change(s) already saved` : 'nothing saved yet'}{m.note ? <span className="block text-xs text-amber-800">{m.note}</span> : null}</span>
                                    <Btn variant="secondary" onClick={() => { const d = dupe; setDupe(null); setCaseId(m._id); if (d.group) { setGrp(d.group); setStep('group-fix'); } else { setLoan(d.l); setStep('fix'); } }}>Continue this case</Btn>
                                </li>
                            ))}
                        </ul>
                        <p className="mt-2">Fixing the same thing twice can double an amount. Continue the existing case, or open a new one only if this is a different problem.</p>
                        <div className="mt-2 flex gap-2">
                            <Btn onClick={() => (dupe.group ? findGroup(true) : choose(dupe.l, dupe.over, true))} disabled={busy}>It is a different problem: open a new case</Btn>
                            <Btn variant="secondary" onClick={() => setDupe(null)}>Cancel</Btn>
                        </div>
                    </div>
                )}
                {step === 'fix' && recentCases.length > 0 && (
                    <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">Reported before: this client had {recentCases.length} similar case(s) in the last two weeks ({recentCases.map((m) => `${m._id} ${m.status}`).join(', ')}). If the same problem keeps coming back, the cause may not be the data.</div>
                )}

                {step === 'enter' && (
                    <div className="mt-4 grid grid-cols-1 gap-4 items-start lg:grid-cols-5">
                      <div className="space-y-4 lg:col-span-2">
                        <div className="rounded-lg border border-gray-200 bg-white p-4">
                            <p className="text-sm font-semibold text-gray-900"><span className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary-1 text-white text-xs">1</span>Paste the report</p>
                            <textarea value={report} onChange={(e) => { setReport(e.target.value); setRead(false); }}
                                rows={7} placeholder={'Paste the full message from the branch here.\n\nExample:\nB023 Lamitan\nLMS Concern: CSF IN shows 15 but should be 0\nLO11 · Group: Magenta · SL# 5 · Name: Juan Dela Cruz'}
                                className="mt-2 w-full border-2 border-dashed border-gray-300 rounded-lg px-3 py-2 text-gray-900 focus:border-primary-1 focus:outline-none" />
                            <div className="mt-3 flex flex-wrap items-center gap-3">
                                <button type="button" onClick={() => readReport()} disabled={busy || !report.trim()}
                                    className="rounded-lg bg-primary-1 px-5 py-2.5 text-sm font-semibold text-white shadow hover:opacity-90 disabled:opacity-40">
                                    {busy ? 'Reading…' : 'Read the report'}
                                </button>
                                {read ? <span className="text-sm text-green-700">✓ Read. The boxes below are filled in. Check them before continuing.</span>
                                    : <span className="text-sm text-gray-500">Paste the message, then press the button. Or skip this and type the details yourself.</span>}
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
                        {recent.length > 0 && (
                            <div>
                                <button type="button" onClick={() => setShowOpen((v) => !v)} className="flex w-full items-center justify-between rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50">
                                    <span>Open cases <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">{recent.length}</span></span>
                                    <span className="text-gray-400">{showOpen ? 'Hide ▴' : 'Show ▾'}</span>
                                </button>
                                {showOpen && <OpenCases cases={recent} onChanged={loadRecent} onContinue={(c) => {
                                    setResume(c._id); setReport(c.report_text || ''); setItems(null); setItemIdx(null); setTargets(null); setRead(true);
                                    setF({ branchCode: c.branch_code || '', lo: c.lo_name || '', group: c.group_name || '', slot: c.slot_no || '', client: c.client_name || '', date: day(c.case_date) || today(), concern: c.concern_type || 'other', reportedBy: c.reported_by || '' });
                                    window.scrollTo({ top: 0, behavior: 'smooth' });
                                }} />}
                            </div>
                        )}
                      </div>
                      <div className="space-y-4 lg:col-span-3">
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
                        {error && <Notice tone="bad">{error}</Notice>}
                        {GUIDE[f.concern] && (
                            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm text-gray-800">
                                <p className="font-semibold text-gray-900">Guide: {CONCERN_TYPES[f.concern]}</p>
                                <p className="mt-2"><b>What it usually is:</b> {GUIDE[f.concern][0]}</p>
                                <p className="mt-1"><b>Check first:</b> {GUIDE[f.concern][1]}</p>
                                <p className="mt-1"><b>What the page changes:</b> {GUIDE[f.concern][2]}</p>
                                {f.concern !== 'custom' && <p className="mt-2 text-xs text-gray-500">The page picked "{CONCERN_TYPES[f.concern]}" from the report. If that is wrong, choose another one in "What is the problem?". Choose "Something else" to change any field yourself.</p>}
                            </div>
                        )}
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
                            <button type="button" onClick={() => (groupFix ? findGroup() : find())} disabled={busy || !f.branchCode.trim() || (groupFix && !f.group.trim() && !f.lo.trim())} className="rounded-lg bg-primary-1 px-5 py-2.5 text-sm font-semibold text-white shadow hover:opacity-90 disabled:opacity-40">{busy ? 'Searching…' : groupFix ? '3. Find the group' : '3. Find the client'}</button>
                        ) : (
                            <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                                <p>{NOT_HANDLED_MESSAGE[f.concern] ?? NOT_HANDLED_MESSAGE.other}</p>
                                {f.concern === 'branch-money' && (() => {
                                    const kind = /beginning\s*balance/i.test(report) ? 'dcs_beginning_balances' : /(ee|er|wtax|w\/tax|expense|voucher)/i.test(report) ? 'dcs_transaction_items' : /fund\s*transfer/i.test(report) ? 'fund_transfer' : 'dcs_transaction_items';
                                    const qs = new URLSearchParams({ kind, branch: normBranchCode(f.branchCode), date: f.date, case: caseId || '' }).toString();
                                    return (
                                        <div className="mt-3 rounded-lg border border-amber-200 bg-white p-3 text-gray-800">
                                            <p className="font-medium">Fix it in Other transactions</p>
                                            <p className="mt-1 text-xs text-gray-600">The DCS reads its beginning balance from "DCS beginning balance", EE / ER / Withheld tax / expenses from "DCS voucher lines", and transfers from "Fund transfers". The link opens the likely one for this branch and date. Change the type there if it is not the right one.</p>
                                            <Link href={`/support/other-transactions?${qs}`} className="mt-2 inline-flex rounded-lg bg-primary-1 px-4 py-2 text-sm font-medium text-white hover:bg-primary-2">Open {f.branchCode ? normBranchCode(f.branchCode) : 'the branch'} on {f.date}</Link>
                                        </div>
                                    );
                                })()}
                                {f.concern === 'lock' && (
                                    <div className="mt-3 rounded-lg border border-amber-200 bg-white p-3 text-gray-800">
                                        <p className="font-medium">Find out why the LO cannot close</p>
                                        <Btn className="mt-2" onClick={checkDay} disabled={busy || !f.branchCode.trim() || !f.lo.trim()}>{busy ? 'Checking…' : `Check ${f.lo || 'the LO'} on ${f.date}`}</Btn>
                                        {!f.lo.trim() && <p className="mt-1 text-xs text-gray-500">Fill in the loan officer (for example LO4) above first.</p>}
                                        {dayCheck && (
                                            <div className="mt-3">
                                                <p className={dayCheck.items.some((i) => i.state === 'blocked') ? 'font-medium text-red-700' : 'font-medium text-green-700'}>{dayCheck.summary}</p>
                                                <ul className="mt-2 divide-y">
                                                    {dayCheck.items.map((i) => (
                                                        <li key={i.groupId} className="py-1.5"><b>{i.name}</b> <span className={{ blocked: 'text-red-700', ok: 'text-green-700', closed: 'text-gray-500', skip: 'text-gray-400' }[i.state]}>· {i.message}</span></li>
                                                    ))}
                                                </ul>
                                                {dayCheck.items.some((i) => i.state === 'closed') && <p className="mt-2 text-xs text-gray-500">A closed group stays closed until it is reopened. Choose "Reopen a closed transaction" as the problem if the branch needs to change it.</p>}
                                            </div>
                                        )}
                                    </div>
                                )}
                                <div className="mt-3 flex flex-wrap gap-2">
                                    <Btn variant="secondary" onClick={openNotHandled} disabled={busy || !f.branchCode.trim()}>Log this case for the developers</Btn>
                                    {f.lo || f.group || f.slot || f.client ? <Btn variant="secondary" onClick={() => setF((p) => ({ ...p, concern: 'custom' }))}>Fix it myself anyway</Btn> : null}
                                </div>
                            </div>
                        )}
                      </div>
                    </div>
                )}

                {step === 'pick' && (
                    <div className="mt-4 rounded-lg border border-gray-200 bg-white p-4 text-sm">
                        <p className="font-medium text-gray-800">Which client is it?</p>
                        {findNote && <p className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">{findNote}</p>}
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

                {step === 'group-fix' && grp && <GroupFixPanel caseId={caseId} group={grp} concern={f.concern} date={f.date} target={targets?.toSlot?.right} onDone={(ok) => { setGrp(null); reset(ok === true); }} />}
                {step === 'fix' && loan && <FixPanel caseId={caseId} loan={loan} concern={f.concern} date={f.date} onDone={reset} targets={targets} />}

                {step === 'done-unhandled' && (
                    <div className="mt-4 rounded-lg border border-gray-200 bg-white p-4 text-sm">
                        <p>Case <b>{caseId}</b> was logged as "not handled here". Pass the reference to the developer team.</p>
                        <Btn className="mt-3" onClick={() => reset(true)}>{items && items.some((it, i) => !it.done && i !== itemIdx) ? 'Next client in this report' : 'New case'}</Btn>
                    </div>
                )}
                </div>
            </div>
        </Layout>
    );
}

// cases per branch (click one for its loan officers) over a period: how many, what kind, how fast they close, who keeps coming back
function CaseStats() {
    const [from, setFrom] = useState(moment().subtract(30, 'days').format('YYYY-MM-DD'));
    const [to, setTo] = useState(today());
    const [by, setBy] = useState('branch');
    const [branchCode, setBranchCode] = useState('');
    const [data, setData] = useState(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    useEffect(() => {
        let off = false;
        (async () => {
            setBusy(true); setErr(null);
            try {
                const qs = new URLSearchParams({ stats: '1', from, to, by, ...(branchCode ? { branchCode } : {}) });
                const r = await fetchWrapper.get(api('cases') + '?' + qs.toString());
                if (off) return;
                if (!r.success) { setErr(r.message || 'Could not load the statistics.'); setData(null); } else setData(r);
            } catch (e) { if (!off) setErr(e?.message || 'Could not load the statistics.'); } finally { if (!off) setBusy(false); }
        })();
        return () => { off = true; };
    }, [from, to, by, branchCode]);
    const preset = (d) => { setFrom(moment().subtract(d, 'days').format('YYYY-MM-DD')); setTo(today()); };
    const concernChips = (m) => Object.entries(m).sort((a, b) => b[1] - a[1]).map(([k, n]) => <span key={k} className="mr-1 inline-block rounded bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-700">{CONCERN_TYPES[k] ?? k} {n}</span>);
    return (
        <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-white p-3 text-sm text-gray-800">
                <span className="font-medium">Period</span>
                <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="border border-gray-300 rounded-lg px-2 py-1.5 text-gray-900" />
                <span>to</span>
                <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="border border-gray-300 rounded-lg px-2 py-1.5 text-gray-900" />
                {[7, 30, 90].map((d) => <button key={d} onClick={() => preset(d)} className="rounded-full border border-gray-300 px-3 py-1 text-xs hover:bg-gray-50">Last {d} days</button>)}
                <span className="ml-3 flex gap-1">{[['branch', 'Per branch'], ['lo', 'Per loan officer']].map(([k, label]) => <button key={k} onClick={() => setBy(k)} className={`rounded-full border px-3 py-1 text-xs ${by === k ? 'border-primary-1 bg-primary-4/30' : 'border-gray-300'}`}>{label}</button>)}</span>
                {branchCode && <span className="rounded-full bg-primary-4 px-3 py-1 text-xs text-primary-2">Branch {branchCode} <button className="ml-1 underline" onClick={() => setBranchCode('')}>clear</button></span>}
            </div>
            {err && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
            {busy && <Spinner />}
            {data && !busy && (
                <>
                    <div className="grid gap-2 sm:grid-cols-5">
                        {[['Cases', data.totals.total], ['Open', data.totals.open], ['Fixed', data.totals.done], ['Not handled here', data.totals.notHandled], ['Cancelled', data.totals.cancelled]].map(([k, v]) => <div key={k} className="rounded-lg border border-gray-200 bg-white px-3 py-2"><p className="text-[11px] uppercase tracking-wide text-gray-500">{k}</p><p className="text-lg font-semibold tabular-nums text-gray-900">{v}</p></div>)}
                    </div>
                    {data.truncated && <p className="text-sm text-amber-800">More than 5,000 cases in this period: only the newest are counted. Use a shorter period.</p>}
                    <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
                        <table className="w-full text-sm">
                            <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500"><tr><th className="p-2.5">{by === 'lo' ? 'Loan officer' : 'Branch'}</th><th className="p-2.5 text-right">Cases</th><th className="p-2.5 text-right">Open</th><th className="p-2.5 text-right">Fixed</th><th className="p-2.5 text-right">Not handled</th><th className="p-2.5 text-right">Avg hours to fix</th><th className="p-2.5 text-right">Oldest open</th><th className="p-2.5">What they were about</th></tr></thead>
                            <tbody className="divide-y divide-gray-100">
                                {data.rows.length === 0 && <tr><td colSpan={8} className="p-3 text-gray-500">No cases in this period.</td></tr>}
                                {data.rows.map((r) => (
                                    <tr key={r.key} className={by === 'branch' && r.branchCode ? 'cursor-pointer hover:bg-primary-4/20' : ''} onClick={() => { if (by === 'branch' && r.branchCode) { setBranchCode(r.branchCode); setBy('lo'); } }} title={by === 'branch' ? 'Click for the loan officers of this branch' : undefined}>
                                        <td className="p-2.5 font-medium text-gray-900">{r.label}{by === 'lo' && r.branchCode ? <span className="ml-2 text-xs font-normal text-gray-500">{r.branchCode}</span> : null}</td>
                                        <td className="p-2.5 text-right tabular-nums">{r.total}</td>
                                        <td className="p-2.5 text-right tabular-nums">{r.open}</td>
                                        <td className="p-2.5 text-right tabular-nums">{r.done}</td>
                                        <td className="p-2.5 text-right tabular-nums">{r.notHandled}</td>
                                        <td className="p-2.5 text-right tabular-nums">{r.avgCloseHours ?? '—'}</td>
                                        <td className={`p-2.5 text-right tabular-nums ${r.oldestOpenDays >= 2 ? 'font-medium text-red-700' : ''}`}>{r.open ? `${r.oldestOpenDays} d` : '—'}</td>
                                        <td className="p-2.5">{concernChips(r.byConcern)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {data.repeats.length > 0 && (
                        <div className="rounded-xl border border-gray-200 bg-white p-3 text-sm">
                            <p className="font-medium text-gray-900">Clients reported more than once</p>
                            <ul className="mt-1 divide-y divide-gray-100">{data.repeats.map((p, i) => <li key={i} className="flex flex-wrap justify-between gap-2 py-1.5"><span><b>{p.client}</b> <span className="text-gray-500">{p.branchCode} {p.group}</span></span><span className="text-gray-700">{p.n} cases · {p.concerns.map((c) => CONCERN_TYPES[c] ?? c).join(', ')}</span></li>)}</ul>
                            <p className="mt-1 text-xs text-gray-500">A client who keeps coming back usually has a cause that fixing the numbers does not remove.</p>
                        </div>
                    )}
                </>
            )}
        </div>
    );
}

// pick the day, fill the new value(s), reason -> lock the group, save, release
function FixPanel(props) {
    return props.concern === 'loan-fees' ? <FeesPanel {...props} /> : props.concern === 'claimed-date' ? <ClaimedDatePanel {...props} /> : <FixPanelInner {...props} />;
}

function FixPanelInner({ caseId, loan, concern, date, onDone, targets }) {
    const [rows, setRows] = useState(null);
    const [rowId, setRowId] = useState(null);
    const [vals, setVals] = useState({});
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState(null);
    const [warn, setWarn] = useState(null);
    const [saved, setSaved] = useState(false);
    const [reply, setReply] = useState(null); // what was really saved, for the message back to the branch
    const [chosen, setChosen] = useState([]); // custom action: the fields support picked
    const [ctx, setCtx] = useState(null);          // the row as it was before its transaction (history, previous row, loan)
    const [lockMine, setLockMine] = useState(false);
    const [reloadTick, setReloadTick] = useState(0);
    const baseAction = ACTIONS[concern];
    const extraKeys = baseAction && !baseAction.custom ? Object.keys(targets ?? {}).filter((k) => targets[k]?.right != null && FIELD_LABEL[k] && !baseAction.fields.some(([f]) => f === k) && !baseAction.preset?.[k]) : [];
    const action = baseAction?.custom
        ? { ...baseAction, fields: chosen.map((k) => [k, ENTITIES.cashCollections.fields[k].label]) }
        : baseAction && { ...baseAction, fields: [...baseAction.fields, ...extraKeys.map((k) => [k, FIELD_LABEL[k]])] };

    useEffect(() => {
        (async () => {
            const r = await fetchWrapper.get(api('record') + `?entity=cashCollections&loanId=${encodeURIComponent(loan._id)}&limit=30`);
            if (!r.success) { setMsg(r.message); setRows([]); return; }
            setRows(r.rows);
            const hit = date ? r.rows.find((x) => day(x.dateAdded) === date) : null;
            setRowId((hit ?? r.rows[0])?._id ?? null);
        })();
    }, [loan._id, date, reloadTick]);

    const row = rows?.find((x) => x._id === rowId);
    useEffect(() => {
        setCtx(null);
        if (!rowId) return;
        fetchWrapper.get(api('cases') + '?rowcontext=' + encodeURIComponent(rowId)).then((r) => setCtx(r.success ? r : null)).catch(() => setCtx(null));
    }, [rowId, reloadTick]);
    useEffect(() => { // start from the action's preset, else the current value. The report's numbers are only shown as hints (marks are not reliable)
        if (!row || !action) return;
        setVals((prev) => Object.fromEntries(action.fields.map(([k]) => [k, action.custom ? (prev[k] ?? row[k] ?? '') : (action.preset?.[k] ?? row[k] ?? 0)])));
        setWarn(null); setMsg(null);
    }, [rowId, concern, chosen.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

    async function save(ack = false) {
        setBusy(true); setMsg(null);
        try {
            const lock = await fetchWrapper.post(api('lock'), { groupId: loan.groupId, action: 'acquire', reason: caseId });
            if (!lock.success) { setMsg(lock.message || 'Could not lock the group. Someone else may be repairing it.'); return; }
            const defs = ENTITIES.cashCollections.fields;
            const changes = Object.fromEntries(action.fields.map(([k]) => [k, vals[k]]).filter(([k, v]) => !sameVal(defs[k], row[k], coerce(defs[k], v))).map(([k, v]) => [k, coerce(defs[k], v)]));
            if (!Object.keys(changes).length) { setMsg('Nothing is different from what is saved now.'); return; }
            const expected = Object.fromEntries(Object.keys(changes).map((k) => [k, row[k] ?? null]));
            const res = await fetchWrapper.post(api('update'), { entity: 'cashCollections', id: row._id, changes, expected, reason: `${caseId}: ${reason.trim()}`, ticketRef: caseId, acknowledgeWarnings: ack });
            if (res.needsAcknowledgement) { setWarn(res.warnings); return; }
            if (!res.success) { setMsg([res.message, ...(res.errors ?? [])].filter(Boolean).join(' ')); return; }
            await fetchWrapper.post(api('cases'), { id: caseId, status: 'done', note: reason.trim() });
            setReply({ changes: res.changes ?? [], date: day(row.dateAdded), reason: reason.trim() });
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
            {reply?.changes?.length > 0 && <ReplyBox caseId={caseId} loan={loan} reply={reply} />}
            <Btn className="mt-3" onClick={() => onDone(true)}>Continue</Btn>
        </div>
    );
    return (
        <div className="mt-4 rounded-lg border border-gray-200 bg-white p-4 text-sm">
            <p className="text-gray-800"><b>{loan.fullName}</b> · {loan.groupName} · Slot {loan.slotNo} · Case <b>{caseId}</b></p>
            <label className="block mt-3">Which day?
                <span className="mt-1 flex items-center gap-2">
                    <Btn variant="secondary" disabled={!(rows.findIndex((x) => x._id === rowId) < rows.length - 1)} onClick={() => setRowId(rows[rows.findIndex((x) => x._id === rowId) + 1]?._id)} title="The previous day of this loan">‹ Older</Btn>
                    <select value={rowId ?? ''} onChange={(e) => setRowId(e.target.value)} className="flex-1 border border-gray-300 rounded-lg px-2 py-1.5 text-gray-900">
                        {rows.map((x) => <option key={x._id} value={x._id}>{day(x.dateAdded)} · paid ₱{peso(x.paymentCollection)} · MCBU ₱{peso(x.mcbuCol)} · CSF in ₱{peso(x.csfIn)}</option>)}
                    </select>
                    <Btn variant="secondary" disabled={!(rows.findIndex((x) => x._id === rowId) > 0)} onClick={() => setRowId(rows[rows.findIndex((x) => x._id === rowId) - 1]?._id)} title="The next day of this loan">Newer ›</Btn>
                </span>
            </label>
            {row && <p className="mt-1 text-xs"><a className="text-primary-2 hover:underline" target="_blank" rel="noreferrer" href={`/support/transaction-editor?client=${encodeURIComponent(loan.clientId)}&loan=${encodeURIComponent(loan._id)}&tab=cashCollections&row=${encodeURIComponent(row._id)}`}>Open this day in the Manual Editor ↗</a></p>}
            {row && <RowSummary row={row} loan={loan} ctx={ctx} newest={rows?.[0]?._id === row._id} />}
            {row && (
                <div className="mt-3 space-y-3">
                    <GroupLockBar groupId={loan.groupId} onChange={setLockMine} />
                    <AnalyzePanel key={`${row._id}:${reloadTick}`} loanId={loan._id} rowId={row._id} locked={lockMine} ticketRef={caseId} onFixed={() => setReloadTick((n) => n + 1)} />
                </div>
            )}
            {action && row && (
                <>
                    <p className="mt-4 font-medium text-gray-800">{action.title}</p>
                    {action.custom && (
                        <label className="block mt-2">Add a field to change
                            <select value="" onChange={(e) => e.target.value && setChosen((c) => [...new Set([...c, e.target.value])])} className={inputCls}>
                                <option value="">Choose…</option>
                                {CUSTOM_FIELDS.filter(([k]) => !chosen.includes(k)).map(([k, d]) => <option key={k} value={k}>{d.label}</option>)}
                            </select>
                        </label>
                    )}
                    <div className="mt-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
                        {action.fields.map(([k, label]) => {
                            const def = ENTITIES.cashCollections.fields[k]; const num = def?.type === 'money' || def?.type === 'int';
                            return (
                                <label key={k}>{label} <span className="text-gray-500">(now {num ? `₱${peso(row[k])}` : String(row[k] ?? '—')})</span>
                                    {def?.type === 'bool'
                                        ? <select value={String(!!vals[k])} onChange={(e) => setVals((p) => ({ ...p, [k]: e.target.value === 'true' }))} className={inputCls}><option value="true">Yes</option><option value="false">No</option></select>
                                        : <input type={num ? 'number' : def?.type === 'date' ? 'date' : 'text'} step={num ? '0.01' : undefined} value={vals[k] ?? ''} onChange={(e) => setVals((p) => ({ ...p, [k]: e.target.value }))} className={inputCls} />}
                                    {num && (targets?.[k]?.right != null || targets?.[k]?.wrong != null) && (
                                        <span className="mt-1 block text-xs text-gray-600">
                                            The report mentions
                                            {targets[k].wrong != null && <> <b>₱{peso(targets[k].wrong)}</b> (marked wrong)</>}
                                            {targets[k].right != null && <> {targets[k].wrong != null ? 'and' : ''} <button type="button" className="font-semibold text-primary-1 underline" onClick={() => setVals((p) => ({ ...p, [k]: targets[k].right }))}>use ₱{peso(targets[k].right)}</button> (marked right)</>}
                                            . The marks are only a hint: check the real figure first.
                                        </span>
                                    )}
                                    {num && targets?.[k]?.wrong != null && Number(vals[k]) === Number(targets[k].wrong) && <span className="block text-xs text-amber-800">This is the amount the report marked as wrong.</span>}
                                </label>
                            );
                        })}
                    </div>
                    <label className="block mt-3">What was wrong? (min 10 characters)
                        <input value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} />
                    </label>
                    {warn && <ul className="mt-2 text-amber-800 list-disc pl-5">{warn.map((w, i) => <li key={i}>{typeof w === 'string' ? w : w.message}</li>)}</ul>}
                    {msg && <p className="mt-2 text-red-700">{msg}</p>}
                    <div className="mt-3 flex gap-2">
                        <Btn onClick={() => save(!!warn)} disabled={busy || reason.trim().length < 10 || !action.fields.length}>{busy ? 'Saving…' : warn ? 'Save anyway' : 'Save'}</Btn>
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


// slots / reopen: one group, one action. Takes the group lock, calls group-action, releases the lock, closes the case.
function GroupFixPanel({ caseId, group, concern, date, target, onDone }) {
    const [info, setInfo] = useState(null);       // fresh group + closed row count
    const [toSlot, setToSlot] = useState(target ? String(target) : '');
    const [day0, setDay0] = useState(date);
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState(null);
    const [done, setDone] = useState(null);
    useEffect(() => {
        (async () => {
            const r = await fetchWrapper.get(api('group-action') + `?groupId=${encodeURIComponent(group._id)}${concern === 'reopen' ? `&date=${day0}` : ''}`);
            r.success ? setInfo(r) : setMsg(r.message);
        })();
    }, [group._id, concern, day0]);
    const g = info?.group ?? group;
    const free = Array.isArray(g.availableSlots) ? g.availableSlots.join(', ') : '';
    const canSave = reason.trim().length >= 10 && !busy && (concern === 'slots' ? Number(toSlot) > Number(g.capacity) : (info?.closedRows ?? 0) > 0);

    async function save() {
        setBusy(true); setMsg(null);
        try {
            const lock = await fetchWrapper.post(api('lock'), { groupId: group._id, action: 'acquire', reason: caseId });
            if (!lock.success) { setMsg(lock.message || 'Could not lock the group. Someone else may be repairing it.'); return; }
            const res = await fetchWrapper.post(api('group-action'), { action: concern === 'slots' ? 'add-slots' : 'reopen', groupId: group._id, toSlot: Number(toSlot), date: day0, reason: `${caseId}: ${reason.trim()}`, caseId });
            if (!res.success) { setMsg(res.message); return; }
            await fetchWrapper.post(api('cases'), { id: caseId, status: 'done', note: res.message });
            setDone(res.message);
        } catch (e) { setMsg(e?.message || 'Save failed.'); } finally {
            try { await fetchWrapper.post(api('lock'), { groupId: group._id, action: 'release' }); } catch (e) { /* lock expires by itself */ }
            setBusy(false);
        }
    }
    if (done) return (
        <div className="mt-4 rounded-lg border border-green-300 bg-green-50 p-4 text-sm text-green-900">
            <p>{done} Case <b>{caseId}</b> is marked done and is in the edit trail.</p>
            <Btn className="mt-3" onClick={() => onDone(true)}>Continue</Btn>
        </div>
    );
    return (
        <div className="mt-4 rounded-lg border border-gray-200 bg-white p-4 text-sm max-w-3xl">
            <p className="text-gray-800"><b>{g.name}</b> · {g.branchName} · {g.loanOfficerName} · Case <b>{caseId}</b></p>
            {concern === 'slots' ? (
                <>
                    <p className="mt-2 text-gray-700">Now: <b>{Number(g.capacity)}</b> slots, <b>{g.noOfClients ?? 0}</b> clients, free slots: {free || 'none'}, status <b>{g.status}</b>.</p>
                    <label className="block mt-3">Add slots up to number
                        <input type="number" min={Number(g.capacity) + 1} value={toSlot} onChange={(e) => setToSlot(e.target.value)} className={inputCls} />
                    </label>
                    {Number(toSlot) > Number(g.capacity) && <p className="mt-1 text-gray-600">New slot(s): {Array.from({ length: Number(toSlot) - Number(g.capacity) }, (_, i) => Number(g.capacity) + 1 + i).join(', ')}. The free slots it has now stay.</p>}
                </>
            ) : (
                <>
                    <label className="block mt-3">Day to open again
                        <input type="date" value={day0} onChange={(e) => setDay0(e.target.value)} className={inputCls} />
                    </label>
                    <p className="mt-2 text-gray-700">{info?.closedRows == null ? 'Checking…' : info.closedRows > 0 ? `${info.closedRows} closed row(s) of ${g.name} on ${day0} will be set back to pending.` : `Nothing is closed for ${g.name} on ${day0}. Check the date.`}</p>
                </>
            )}
            <label className="block mt-3">What was wrong? (min 10 characters)
                <input value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} />
            </label>
            {msg && <p className="mt-2 text-red-700">{msg}</p>}
            <div className="mt-3 flex gap-2">
                <Btn onClick={save} disabled={!canSave}>{busy ? 'Saving…' : concern === 'slots' ? 'Add the slots' : 'Open the transaction'}</Btn>
                <Btn variant="secondary" onClick={() => onDone(false)}>Cancel</Btn>
            </div>
        </div>
    );
}


// Open cases: review what was already saved under the case, then continue it or close it with a note.
// what the selected day looks like now, so the right figure can be judged before anything is typed
const SUMMARY_FIELDS = ['targetCollection', 'paymentCollection', 'excess', 'loanBalance', 'activeLoan', 'mcbu', 'mcbuCol', 'mcbuWithdrawal', 'mcbuReturnAmt', 'mcbuInterest', 'csf', 'csfCollection', 'csfIn', 'csfWithdrawal', 'csfReturnAmt'];
// The figures the day started with. A closed / completed row zeroes its own target and active loan, so they come from the row's history,
// else from the loan's previous saved row, else from the loan itself (in that order).
function BeforeBlock({ row, loan, ctx }) {
    if (!ctx) return null;
    const n = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
    const first = (...c) => c.filter(Boolean).find((x) => x.value !== null && x.value !== undefined && !Number.isNaN(x.value));
    const h = ctx.history && typeof ctx.history === 'object' ? ctx.history : {};
    const active = first({ value: n(h.activeLoan), src: 'row history' }, { value: n(ctx.prev?.activeLoan) || null, src: `previous row ${day(ctx.prev?.dateAdded)}` }, { value: n(ctx.prev?.targetCollection) || null, src: `previous row ${day(ctx.prev?.dateAdded)}` }, { value: n(ctx.loan?.activeLoan), src: 'loan' });
    const target = first({ value: n(row.targetCollection) || null, src: 'row' }, { value: n(ctx.prev?.targetCollection) || null, src: `previous row ${day(ctx.prev?.dateAdded)}` }, active && { value: active.value, src: active.src });
    const balance = first({ value: n(h.loanBalance), src: 'row history' }, { value: n(ctx.prev?.loanBalance), src: `previous row ${day(ctx.prev?.dateAdded)}` });
    const closed = ['closed', 'completed'].includes(row.status);
    const cell = (label, v) => <div className="rounded-md bg-white px-2 py-1.5 border border-amber-200"><span className="block text-[11px] text-gray-500">{label}</span><span className="tabular-nums text-gray-900">{v}</span></div>;
    const items = [
        active && cell(`Active loan before (${active.src})`, `₱${peso(active.value)}`),
        target && cell(`Target collection (${target.src})`, `₱${peso(target.value)}`),
        balance && cell(`Loan balance before (${balance.src})`, `₱${peso(balance.value)}`),
        n(h.excess) ? cell('Excess in history', `₱${peso(h.excess)}`) : null,
        n(h.collection) ? cell('Payment in history', `₱${peso(h.collection)}`) : null,
    ].filter(Boolean);
    if (!items.length) return null;
    return (
        <div className="mt-3">
            <p className="text-xs font-medium text-amber-900">{closed ? 'Before this day closed the loan' : 'What this day started with'}</p>
            <div className="mt-1" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 8 }}>{items.map((c, i) => <React.Fragment key={i}>{c}</React.Fragment>)}</div>
        </div>
    );
}

function RowSummary({ row, loan, newest, ctx }) {
    const defs = ENTITIES.cashCollections.fields;
    const remark = row.remarks && typeof row.remarks === 'object' ? (row.remarks.value ?? row.remarks.label) : row.remarks;
    const cell = (label, value) => <div className="rounded-md bg-white px-2 py-1.5 border border-gray-200"><span className="block text-[11px] text-gray-500">{label}</span><span className="tabular-nums text-gray-900">{value}</span></div>;
    return (
        <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
                <p className="font-medium text-gray-800">Selected record · {day(row.dateAdded)}</p>
                <span className="rounded-full bg-gray-200 px-2 py-0.5 text-xs text-gray-700">{row.status}{row.draft ? ' · draft' : ''}</span>
                {newest && <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs text-green-800">newest row of this loan</span>}
                {remark && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">{String(remark)}</span>}
            </div>
            {loan && <p className="mt-1 text-xs text-gray-600">Loan now: cycle {loan.loanCycle ?? '—'} · {loan.status} · balance ₱{peso(loan.loanBalance)} · MCBU ₱{peso(loan.mcbu)} · CSF ₱{peso(loan.csf)}</p>}
            <div className="mt-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8 }}>
                {SUMMARY_FIELDS.filter((k) => defs[k] && row[k] !== null && row[k] !== undefined && Number(row[k]) !== 0).map((k) => <React.Fragment key={k}>{cell(defs[k].label, `₱${peso(row[k])}`)}</React.Fragment>)}
                {row.advanceDays ? cell('Advance days', row.advanceDays) : null}
            </div>
            <BeforeBlock row={row} loan={loan} ctx={ctx} />
            <p className="mt-2 text-xs text-gray-500">Figures that are zero are not shown. Saving a new payment, excess, remarks or advance days also updates this row's history{newest ? ' and the loan\'s history (this is the newest row)' : ''}, the same as a normal save.</p>
        </div>
    );
}

const ageDays = (c) => Math.floor((Date.now() - new Date(c.created_at).getTime()) / 86400000);
function OpenCases({ cases, onChanged, onContinue }) {
    const [filter, setFilter] = useState('');
    const [all, setAll] = useState(false);
    const [openId, setOpenId] = useState(null);
    const [detail, setDetail] = useState(null);
    const [outcome, setOutcome] = useState('done');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState(null);

    async function review(id) {
        if (openId === id) { setOpenId(null); return; }
        setOpenId(id); setDetail(null); setMsg(null); setNote(''); setOutcome('done');
        const r = await fetchWrapper.get(api('cases') + '?id=' + encodeURIComponent(id));
        if (r.success) { setDetail(r); setOutcome(r.edits?.length ? 'done' : 'cancelled'); } else setMsg(r.message);
    }
    async function close(id) {
        setBusy(true); setMsg(null);
        try {
            const r = await fetchWrapper.post(api('cases'), { id, status: outcome, note: note.trim() });
            if (!r.success) { setMsg(r.message || 'Could not close the case.'); return; }
            setOpenId(null); setDetail(null); onChanged();
        } finally { setBusy(false); }
    }
    const needle = filter.trim().toLowerCase();
    const shown = cases.filter((c) => !needle || `${c._id} ${c.branch_code} ${c.client_name ?? ''} ${c.group_name ?? ''} ${c.lo_name ?? ''} ${c.reported_by ?? ''}`.toLowerCase().includes(needle));
    const OUTCOME = { done: 'Fixed (the problem is solved)', cancelled: 'Cancel (not needed, wrong or duplicate)', 'not-handled': 'Pass to the developers' };
    return (
        <div className="rounded-lg border border-gray-200 bg-white p-4 text-sm">
            <p className="font-medium text-gray-800">Open cases <span className="font-normal text-gray-500">({cases.length}). A case stays open until you close it.</span></p>
            <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search open cases: reference, branch code, client, group" className={inputCls} />
            {shown.length === 0 && <p className="mt-2 text-gray-500">No open case matches.</p>}
            <ul className="mt-2 divide-y">
                {shown.slice(0, all ? 200 : 15).map((c) => (
                    <li key={c._id} className="py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <span>{c._id} · {c.branch_code} {c.client_name || c.group_name || ''} · {CONCERN_TYPES[c.concern_type] ?? c.concern_type} <span className="text-gray-500">· {day(c.created_at)}</span>{ageDays(c) >= 2 && <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-medium text-red-800">{ageDays(c)} days open</span>}</span>
                            <span className="flex gap-2">
                                <Btn variant="secondary" onClick={() => onContinue(c)}>Continue</Btn>
                                <Btn variant="outline" onClick={() => review(c._id)}>{openId === c._id ? 'Hide' : 'Review / close'}</Btn>
                            </span>
                        </div>
                        {openId === c._id && (
                            <div className="mt-2 rounded-lg bg-gray-50 p-3">
                                {!detail ? <Spinner /> : (
                                    <>
                                        {detail.case.report_text && <p className="whitespace-pre-wrap text-xs text-gray-600 max-h-28 overflow-y-auto">{detail.case.report_text}</p>}
                                        <p className="mt-2 text-gray-800">{detail.edits.length ? `${detail.edits.length} change(s) were already saved under this case:` : 'Nothing was changed under this case yet.'}</p>
                                        {detail.edits.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs text-gray-700">{detail.edits.slice(0, 6).map((e) => <li key={e._id}>{day(e.edited_at)} · {e.entity_type} · {(e.changes ?? []).map((x) => x.field).join(', ')} · {e.user_name}</li>)}</ul>}
                                        <label className="mt-3 block">How should it end?
                                            <select value={outcome} onChange={(e) => setOutcome(e.target.value)} className={inputCls}>
                                                {Object.entries(OUTCOME).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                                            </select>
                                        </label>
                                        <label className="mt-2 block">Note (min 5 characters)
                                            <input value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} placeholder="What happened with this case?" />
                                        </label>
                                        {msg && <p className="mt-2 text-red-700">{msg}</p>}
                                        <Btn className="mt-3" onClick={() => close(c._id)} disabled={busy || note.trim().length < 5}>{busy ? 'Closing…' : 'Close the case'}</Btn>
                                    </>
                                )}
                            </div>
                        )}
                    </li>
                ))}
            </ul>
            {shown.length > 15 && !all && <button className="mt-2 text-primary-2 hover:underline" onClick={() => setAll(true)}>Show all {shown.length}</button>}
        </div>
    );
}

// the message to post back in the branch chat, built from what was really saved (English or Tagalog, editable, one click to copy)
function ReplyBox({ caseId, loan, reply, defs = ENTITIES.cashCollections.fields }) {
    const [lang, setLang] = useState('tl');
    const make = (l) => buildReply({ lang: l, client: loan.fullName, group: loan.groupName, slot: loan.slotNo, date: reply.date, changes: reply.changes, defs, reason: reply.reason, caseId });
    const [text, setText] = useState(() => make('tl'));
    const [copied, setCopied] = useState(false);
    const copy = async () => { try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch (e) { /* clipboard blocked: select the text by hand */ } };
    return (
        <div className="mt-3 rounded-lg border border-green-300 bg-white p-3 text-gray-900">
            <p className="font-medium">Message to post back <span className="font-normal text-gray-500">(edit it if you like, then paste it in the branch chat)</span></p>
            <div className="mt-1 flex gap-2 text-xs">{[['tl', 'Tagalog'], ['en', 'English']].map(([k, label]) => <button key={k} onClick={() => { setLang(k); setText(make(k)); }} className={`rounded-full border px-3 py-1 ${lang === k ? 'border-primary-1 bg-primary-4/30' : 'border-gray-300'}`}>{label}</button>)}</div>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} className="mt-2 w-full border border-gray-300 rounded-lg px-2 py-1.5 text-sm" />
            <Btn variant="outline" onClick={copy}>{copied ? 'Copied' : 'Copy message'}</Btn>
        </div>
    );
}


// "Pa bago po ng date sa Claimed list": the date of a claimed record (unclaimed_amount_transactions.date_added) is the day it was
// claimed. Records are found by loan id OR client id; the new day cannot be before the day the amount became unclaimed.
function ClaimedDatePanel({ caseId, loan, targets, onDone }) {
    const [data, setData] = useState(null);
    const [pickId, setPickId] = useState(null);
    const [day0, setDay0] = useState('');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState(null);
    const [warn, setWarn] = useState(null);
    const [reply, setReply] = useState(null);
    const [lockMine, setLockMine] = useState(false);
    useEffect(() => {
        fetchWrapper.get(api('cases') + `?claimed=1&clientId=${encodeURIComponent(loan.clientId ?? '')}&loanId=${encodeURIComponent(loan._id ?? '')}`).then((r) => {
            if (!r.success) { setMsg(r.message); setData({ records: [], notClaimedYet: [] }); return; }
            setData(r);
            const claimed = r.records.filter((x) => x.status === 'claimed');
            if (claimed.length === 1) setPickId(claimed[0]._id);
        }).catch((e) => { setMsg(e?.message || 'Could not load the records.'); setData({ records: [], notClaimedYet: [] }); });
    }, [loan._id, loan.clientId]);
    if (!data) return <div className="mt-6"><Spinner /></div>;
    const rec = data.records.find((x) => x._id === pickId);
    const today0 = moment().format('YYYY-MM-DD');
    const wantsRight = targets?.date?.right; const wantsWrong = targets?.date?.wrong;
    const timePart = rec ? (String(rec.claimedAt ?? '').replace('T', ' ').slice(11, 19) || '00:00:00') : '00:00:00';

    async function save(ack = false) {
        setBusy(true); setMsg(null);
        try {
            const lock = await fetchWrapper.post(api('lock'), { groupId: loan.groupId, action: 'acquire', reason: caseId });
            if (!lock.success) { setMsg(lock.message || 'Could not lock the group. Someone else may be repairing it.'); return; }
            const next = `${day0} ${timePart}`;
            const res = await fetchWrapper.post(api('update'), { entity: 'unclaimed_amount_transactions', id: rec._id, changes: { date_added: next }, expected: { date_added: rec.claimedAt }, reason: `${caseId}: ${reason.trim()}`, ticketRef: caseId, acknowledgeWarnings: ack });
            if (res.needsAcknowledgement) { setWarn(res.warnings); return; }
            if (!res.success) { setMsg([res.message, ...(res.errors ?? [])].map((x) => (typeof x === 'string' ? x : x?.message)).filter(Boolean).join(' ')); return; }
            await fetchWrapper.post(api('cases'), { id: caseId, status: 'done', note: reason.trim() });
            setReply({ changes: res.changes ?? [], date: day0, reason: reason.trim() });
        } catch (e) { setMsg(e?.message || 'Save failed.'); } finally {
            try { await fetchWrapper.post(api('lock'), { groupId: loan.groupId, action: 'release' }); } catch (e) { /* lock expires by itself */ }
            setBusy(false);
        }
    }
    if (reply) return (
        <div className="mt-4 rounded-lg border border-green-300 bg-green-50 p-4 text-sm text-green-900">
            <p>Saved. Case <b>{caseId}</b> is marked done and the change is in the edit trail under that reference.</p>
            <ReplyBox caseId={caseId} loan={loan} reply={reply} defs={ENTITIES.unclaimed_amount_transactions.fields} />
            <Btn className="mt-3" onClick={() => onDone(true)}>Continue</Btn>
        </div>
    );
    const claimed = data.records.filter((x) => x.status === 'claimed');
    return (
        <div className="mt-4 rounded-lg border border-gray-200 bg-white p-4 text-sm">
            <p className="text-gray-800"><b>{loan.fullName}</b> · {loan.groupName} · Slot {loan.slotNo} · Case <b>{caseId}</b></p>
            <p className="mt-1 text-gray-600">The Claimed list shows the day a transaction was <b>claimed</b>. Pick the record and the day it should show. Records are matched by this client's loan id or client id.</p>
            {data.records.length === 0 && <p className="mt-3 text-amber-800">No unclaimed / claimed record was found for this client{data.notClaimedYet.length ? '' : '. If the client is an offset that was never entered in Unclaimed Transactions, it has to be claimed there first'}.</p>}
            {data.records.length > 0 && (
                <table className="mt-3 w-full text-xs">
                    <thead className="bg-gray-50 text-left text-gray-500"><tr><th className="p-2 w-8" /><th className="p-2">Type</th><th className="p-2">Status</th><th className="p-2">Unclaimed since</th><th className="p-2">Date in the Claimed list</th><th className="p-2 text-right">Amount</th><th className="p-2">Matched by</th></tr></thead>
                    <tbody>
                        {data.records.map((x) => (
                            <tr key={x._id} className="border-t border-gray-100">
                                <td className="p-2"><input type="radio" name="claimedRec" disabled={x.status !== 'claimed'} checked={pickId === x._id} onChange={() => { setPickId(x._id); setWarn(null); setMsg(null); }} /></td>
                                <td className="p-2 capitalize">{x.source}</td>
                                <td className="p-2"><span className={`rounded-full px-2 py-0.5 ${x.status === 'claimed' ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>{x.status}</span></td>
                                <td className="p-2 tabular-nums">{x.entryDay || '—'}</td>
                                <td className="p-2 tabular-nums font-medium">{x.status === 'claimed' ? day(x.claimedAt) : '—'}</td>
                                <td className="p-2 text-right tabular-nums">{x.amount == null ? '—' : `₱${peso(x.amount)}`}</td>
                                <td className="p-2 text-gray-500">{x.matchedBy === 'loan' ? 'loan id' : 'client id'}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            {data.notClaimedYet.length > 0 && <p className="mt-2 text-xs text-amber-800">Still unclaimed (not in the Claimed list at all): {data.notClaimedYet.map((c) => `${c.entryDay} · ₱${peso(c.amount)}`).join('; ')}. Claim these on the Unclaimed Transactions page.</p>}
            {claimed.length === 0 && data.records.length > 0 && <p className="mt-2 text-amber-800">None of these is claimed yet, so there is no claimed date to change.</p>}
            {rec && (
                <>
                    <div className="mt-4"><GroupLockBar groupId={loan.groupId} onChange={setLockMine} /></div>
                    <label className="block mt-3">Which day should the Claimed list show?
                        <input type="date" value={day0} min={rec.entryDay || undefined} max={today0} onChange={(e) => { setDay0(e.target.value); setWarn(null); }} className={inputCls} />
                    </label>
                    {(wantsRight || wantsWrong) && (
                        <span className="mt-1 block text-xs text-gray-600">
                            The report mentions {wantsWrong && <><b>{wantsWrong}</b> (marked wrong)</>}{wantsWrong && wantsRight ? ' and ' : ''}{wantsRight && <><button type="button" className="font-semibold text-primary-1 underline" onClick={() => setDay0(wantsRight)}>use {wantsRight}</button> (marked right)</>}. The marks are only a hint: check the day the amount really became unclaimed ({rec.entryDay || 'unknown'}).
                        </span>
                    )}
                    {day0 && day(rec.claimedAt) === day0 && <span className="mt-1 block text-xs text-amber-800">This is the date it already shows.</span>}
                    <label className="block mt-3">What was wrong? (min 10 characters)
                        <input value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="e.g. Claimed late on Dec 14, should show Dec 3 as reported by the BM" />
                    </label>
                    {warn && <ul className="mt-2 text-amber-800 list-disc pl-5">{warn.map((w, i) => <li key={i}>{typeof w === 'string' ? w : w.message}</li>)}</ul>}
                    {msg && <p className="mt-2 text-red-700">{msg}</p>}
                    <div className="mt-3 flex gap-2">
                        <Btn onClick={() => save(!!warn)} disabled={busy || !day0 || day(rec.claimedAt) === day0 || reason.trim().length < 10}>{busy ? 'Saving…' : warn ? 'Save anyway' : 'Save'}</Btn>
                        <Btn variant="secondary" onClick={() => onDone(false)}>Cancel</Btn>
                    </div>
                </>
            )}
            {!rec && <div className="mt-3 flex gap-2">{msg && <p className="text-red-700">{msg}</p>}<Btn variant="secondary" onClick={() => onDone(false)}>Cancel</Btn></div>}
        </div>
    );
}

// loan release fees: loan vs release-day row vs the fee rules. Both fixes use the normal validated + audited update.
function FeesPanel({ caseId, loan, onDone }) {
    const [data, setData] = useState(null);
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState(null);
    const [warn, setWarn] = useState(null);
    const [saved, setSaved] = useState([]);
    const load = async () => { const r = await fetchWrapper.get(api('loan-fees') + `?loanId=${encodeURIComponent(loan._id)}`); r.success ? setData(r) : setMsg(r.message); };
    useEffect(() => { load(); }, [loan._id]); // eslint-disable-line react-hooks/exhaustive-deps

    async function apply(rule, ack = false) {
        const list = data.findings.filter((x) => x.rule === rule && x.fixable);
        if (!list.length) return;
        setBusy(true); setMsg(null);
        try {
            const lock = await fetchWrapper.post(api('lock'), { groupId: loan.groupId, action: 'acquire', reason: caseId });
            if (!lock.success) { setMsg(lock.message || 'Could not lock the group.'); return; }
            const entity = list[0].entity; const id = list[0].id;
            const rec = await fetchWrapper.get(api('record') + `?entity=${entity}&id=${encodeURIComponent(id)}`);
            if (!rec.success) { setMsg(rec.message); return; }
            const changes = Object.fromEntries(list.map((x) => [x.field, x.expected]));
            const expected = Object.fromEntries(list.map((x) => [x.field, rec.record[x.field] ?? null]));
            const res = await fetchWrapper.post(api('update'), { entity, id, changes, expected, reason: `${caseId}: ${reason.trim()}`, ticketRef: caseId, acknowledgeWarnings: ack });
            if (res.needsAcknowledgement) { setWarn({ rule, items: res.warnings }); return; }
            if (!res.success) { setMsg([res.message, ...(res.errors ?? [])].map((e) => (typeof e === 'string' ? e : e?.message)).filter(Boolean).join(' ')); return; }
            setWarn(null); setSaved((p) => [...p, rule === 'row-vs-loan' ? 'The release-day row now carries the loan\'s fees.' : 'The loan\'s fees were set to the rules.']);
            await load();
        } catch (e) { setMsg(e?.message || 'Save failed.'); } finally {
            try { await fetchWrapper.post(api('lock'), { groupId: loan.groupId, action: 'release' }); } catch (e) { /* expires by itself */ }
            setBusy(false);
        }
    }
    async function finish() { await fetchWrapper.post(api('cases'), { id: caseId, status: 'done', note: saved.join(' ') || reason.trim() }); onDone(true); }

    if (!data) return <div className="mt-6">{msg ? <p className="text-red-700 text-sm">{msg}</p> : <Spinner />}</div>;
    const rowFindings = data.findings.filter((x) => x.rule === 'row-vs-loan');
    const ruleFindings = data.findings.filter((x) => x.rule === 'loan-vs-rules');
    const other = data.findings.filter((x) => x.rule === 'no-row');
    const reasonOk = reason.trim().length >= 10;
    return (
        <div className="mt-4 rounded-lg border border-gray-200 bg-white p-4 text-sm max-w-4xl">
            <p className="text-gray-800"><b>{data.loan.fullName}</b> · {data.loan.groupName} · Slot {data.loan.slotNo} · cycle {data.loan.loanCycle} · principal ₱{peso(data.loan.principalLoan)} · Case <b>{caseId}</b></p>
            <p className="mt-1 text-gray-600">Release-day row: {data.row ? <>{day(data.row.dateAdded)} ({data.row.status}{data.row.draft ? ', draft' : ''})</> : 'none found'}. The LOR and the DCS show the fees of this row.</p>
            <table className="mt-3 w-full text-xs"><thead className="bg-gray-50 text-left text-gray-500"><tr><th className="p-2">Fee</th><th className="p-2">By the rules</th><th className="p-2">Loan has</th><th className="p-2">Release row has</th></tr></thead>
                <tbody>{data.table.map((t) => {
                    const badRow = data.row && Math.abs(t.row - t.loan) > 0.01; const badRule = Math.abs(t.loan - t.rule) > 0.01;
                    return <tr key={t.field} className="border-t border-gray-100"><td className="p-2 font-medium">{t.label}</td><td className="p-2 tabular-nums">₱{peso(t.rule)}</td><td className={`p-2 tabular-nums ${badRule ? 'text-amber-700' : ''}`}>₱{peso(t.loan)}</td><td className={`p-2 tabular-nums ${badRow ? 'text-red-700 font-semibold' : ''}`}>{t.row == null ? '—' : `₱${peso(t.row)}`}</td></tr>;
                })}</tbody></table>
            {other.map((x, i) => <p key={i} className="mt-2 text-red-700">{x.message}</p>)}
            {!data.findings.length && <p className="mt-3 text-green-700">The loan, its release-day row and the fee rules all agree. If the fee still does not show, the LOR may be merging this client's reloan rows: log the case for the developers with the date and group.</p>}
            {rowFindings.length > 0 && <p className="mt-3 text-gray-800"><b>Row differs from the loan</b> (the usual reason a fee does not show): {rowFindings.map((x) => `${x.message}`).join(' ')}</p>}
            {ruleFindings.length > 0 && <p className="mt-2 text-gray-800"><b>Loan differs from the rules</b>: {ruleFindings.map((x) => x.message).join(' ')}</p>}
            {(rowFindings.length > 0 || ruleFindings.length > 0) && (
                <>
                    <label className="block mt-3">What was wrong? (min 10 characters)
                        <input value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} />
                    </label>
                    {warn && <ul className="mt-2 text-amber-800 list-disc pl-5">{warn.items.map((w, i) => <li key={i}>{typeof w === 'string' ? w : w.message}</li>)}</ul>}
                    <div className="mt-3 flex flex-wrap gap-2">
                        {rowFindings.length > 0 && <Btn onClick={() => apply('row-vs-loan', warn?.rule === 'row-vs-loan')} disabled={busy || !reasonOk}>{warn?.rule === 'row-vs-loan' ? 'Save anyway' : 'Copy the loan\'s fees onto the row'}</Btn>}
                        {ruleFindings.length > 0 && <Btn variant="secondary" onClick={() => apply('loan-vs-rules', warn?.rule === 'loan-vs-rules')} disabled={busy || !reasonOk}>{warn?.rule === 'loan-vs-rules' ? 'Save anyway' : 'Set the loan\'s fees to the rules'}</Btn>}
                    </div>
                </>
            )}
            {saved.map((m, i) => <p key={i} className="mt-2 text-green-700">✓ {m}</p>)}
            {msg && <p className="mt-2 text-red-700">{msg}</p>}
            <div className="mt-4 flex gap-2">
                <Btn variant={saved.length ? 'primary' : 'secondary'} onClick={finish} disabled={busy || (!saved.length && !reasonOk)}>{saved.length ? 'Done: close the case' : 'Nothing to change: close the case'}</Btn>
                <Btn variant="secondary" onClick={() => onDone(false)}>Cancel</Btn>
            </div>
        </div>
    );
}
