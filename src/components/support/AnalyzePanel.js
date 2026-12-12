// "Analyze" a transaction (read-only) and hand selected fixes to the normal editor ("Repair").
// Nothing is saved here: Repair pre-fills the editor, where validation, reason, review and the audit trail still apply.
import React, { useState } from 'react';
import { fetchWrapper } from '@/lib/fetch-wrapper';
import { getApiBaseUrl } from '@/lib/constants';
import { Btn, Chip } from '@/components/support/ui';
import { MIN_REASON_LENGTH } from '@/lib/support-edit-config';

const api = (p) => getApiBaseUrl() + 'support/' + p;
const ENTITY_LABEL = { cashCollections: 'Cash collection', loans: 'Loan', client: 'Client' };
const SEV = { error: 'text-red-700 bg-red-50 border-red-200', warning: 'text-amber-800 bg-amber-50 border-amber-200', info: 'text-gray-700 bg-gray-50 border-gray-200' };
const show = (v) => (v === null || v === undefined || v === '' ? '—' : String(v));
const keyOf = (i) => `${i.entity}:${i.id}:${i.field}`;

export default function AnalyzePanel({ loanId, rowId, locked, onRepair, onFixed, ticketRef }) {
    const [data, setData] = useState(null);
    const [picked, setPicked] = useState({});
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const [reason, setReason] = useState('');
    const [date, setDate] = useState(''); // optional: analyze the collection of this day (only when no row is selected)
    const [fixing, setFixing] = useState(false);
    const [outcome, setOutcome] = useState(null);

    async function run(keepOutcome = false) {
        setBusy(true); setErr(null); if (keepOutcome !== true) setOutcome(null);
        try {
            const res = await fetchWrapper.get(api('analyze') + '?loanId=' + encodeURIComponent(loanId) + (rowId ? '&rowId=' + encodeURIComponent(rowId) : date ? '&date=' + date : ''));
            if (!res.success) { setErr(res.message); setData(null); return; }
            setData(res);
            setPicked(Object.fromEntries(res.issues.filter((i) => i.repairable && !i.review).map((i) => [keyOf(i), true])));
        } catch (e) { setErr(e?.message || 'Analyze failed.'); } finally { setBusy(false); }
    }

    // Step 1: the server says what it WOULD change (nothing is saved). Step 2: the support user ticks what they checked and confirms.
    const [review, setReview] = useState(null);   // { results, ok: {key: bool} }
    const [checkedAll, setCheckedAll] = useState(false);
    const autoPicked = (data?.issues ?? []).filter((i) => i.auto && picked[keyOf(i)]);
    const payload = (list) => list.map((i) => ({ entity: i.entity, id: i.id, field: i.field, current: i.current, expected: i.expected }));
    async function startReview() {
        setFixing(true); setErr(null); setOutcome(null);
        try {
            const res = await fetchWrapper.post(api('analyze-fix'), { loanId, rowId: rowId || undefined, date: (!rowId && date) || undefined, dryRun: true, items: payload(autoPicked) });
            if (!res.success) { setErr(res.message || 'Could not prepare the review.'); return; }
            const items = res.results.filter((r) => r.status === 'preview');
            setReview({ results: res.results, ok: Object.fromEntries(items.map((r) => [r.key, r.risk !== 'high'])) }); setCheckedAll(false);
        } catch (e) { setErr(e?.message || 'Could not prepare the review.'); } finally { setFixing(false); }
    }
    const reviewItems = (review?.results ?? []).filter((r) => r.status === 'preview');
    const accepted = reviewItems.filter((r) => review.ok[r.key]);
    async function saveReviewed() {
        setFixing(true); setErr(null);
        try {
            const res = await fetchWrapper.post(api('analyze-fix'), { loanId, rowId: rowId || undefined, date: (!rowId && date) || undefined, reviewed: true, reason: reason.trim(), ticketRef: ticketRef || undefined, items: payload(accepted) });
            if (!res.success) { setErr(res.message || 'Fix failed.'); return; }
            setOutcome(res); setReview(null); setReason('');
            await run(true);
            onFixed?.(res);
        } catch (e) { setErr(e?.message || 'Fix failed.'); } finally { setFixing(false); }
    }
    const byEntity = (entity) => (data?.issues ?? []).filter((i) => i.entity === entity && i.repairable && picked[keyOf(i)] && i.expected !== null && i.expected !== undefined);
    function repair(entity) {
        const fixes = byEntity(entity);
        if (!fixes.length) return;
        const target = fixes[0];
        onRepair({
            entity, id: target.id,
            draft: Object.fromEntries(fixes.map((f) => [f.field, f.expected])),
            fix: { source: 'analyze', fields: Object.fromEntries(fixes.map((f) => [f.field, { rule: f.rule, suggested: f.expected }])) },
            reason: `Repair from Analyze (${data.row ? String(data.row.dateAdded).slice(0, 10) : 'loan'}): ${fixes.map((f) => f.field).join(', ')}.`,
        });
    }

    // One-click sync of a single issue: opens the editor with just this field filled in (same review / reason / audit as Repair).
    const canSync = (i) => !!onRepair && i.repairable && i.expected !== null && i.expected !== undefined;
    function syncOne(i) {
        onRepair({ entity: i.entity, id: i.id, draft: { [i.field]: i.expected }, fix: { source: 'analyze', fields: { [i.field]: { rule: i.rule, suggested: i.expected } } }, reason: `Sync ${i.field} from Analyze (${data.row ? String(data.row.dateAdded).slice(0, 10) : 'loan'}): ${show(i.current)} → ${show(i.expected)}.` });
    }

    return (
        <div className="rounded-xl border border-gray-200 bg-white shadow-sm p-4 lg:p-5">
            <div className="flex flex-wrap items-center gap-3">
                <p className="font-semibold text-gray-900">Analyze this transaction</p>
                <span className="text-xs text-gray-500">{rowId ? 'The selected collection row' : date ? `The collection of ${date}` : 'The collection on the system date (or the newest row)'} compared with its loan, group and client. Read-only.</span>
                {!rowId && <label className="text-xs text-gray-600">Day <input type="date" value={date} onChange={(e) => { setDate(e.target.value); setData(null); setReview(null); }} className="ml-1 border border-gray-300 rounded-lg px-2 py-1 text-gray-900" /></label>}
                <Btn className="ml-auto" onClick={() => run()} disabled={busy || fixing || !loanId}>{busy ? 'Analyzing…' : data ? 'Analyze again' : 'Analyze'}</Btn>
            </div>
            {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
            {data && (
                <div className="mt-4">
                    <p className="text-sm text-gray-700 mb-2">
                        {data.row ? <>Checked the row of <b>{String(data.row.dateAdded).slice(0, 10)}</b>{data.row.draft ? ' (draft)' : ''}.</> : 'This loan has no collection rows.'}
                        {data.noRowToday && !rowId && !date && <> There is no collection for the system date ({data.today}) — use “Restore a missing collection” on the Cash collections tab if one was deleted.</>}
                        {' '}<b>{data.counts.error}</b> error(s), <b>{data.counts.warning}</b> warning(s), <b>{data.counts.info}</b> note(s){data.counts.auto > 0 && <>, <b className="text-green-700">{data.counts.auto}</b> safe to fix now</>}.
                    </p>
                    {data.issues.length === 0 ? <p className="text-sm text-green-700">No problems found.</p> : (
                        <ul className="space-y-2">
                            {data.issues.map((i) => (
                                <li key={keyOf(i)} className={`rounded-lg border px-3 py-2 text-sm ${SEV[i.severity]}`}>
                                    <div className="flex items-start gap-3">
                                        {i.repairable && i.expected !== null && i.expected !== undefined
                                            ? <input type="checkbox" className="mt-1" checked={!!picked[keyOf(i)]} onChange={(e) => setPicked({ ...picked, [keyOf(i)]: e.target.checked })} />
                                            : <span className="w-4" />}
                                        <div className="flex-1">
                                            <div className="flex flex-wrap items-center gap-2"><Chip>{ENTITY_LABEL[i.entity] ?? i.entity}</Chip><b>{i.field}</b>{i.auto && <span className="rounded-full bg-green-100 px-2 text-xs text-green-800">safe to fix now</span>}{i.review && <span className="text-xs">(review first)</span>}</div>
                                            <p>{i.message}</p>
                                            {(i.repairable || i.current !== null) && <p className="text-xs mt-0.5 opacity-80">Now: <b>{show(i.current)}</b>{i.expected !== null && i.expected !== undefined && <> → Expected: <b>{show(i.expected)}</b></>}</p>}
                                        </div>
                                        {canSync(i) && <Btn variant="secondary" onClick={() => syncOne(i)} disabled={!locked} title={locked ? 'Open the editor with this value filled in' : 'Lock the group first'}>Sync</Btn>}
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                    {outcome && (
                        <div className="mt-4 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-900">
                            <b>{outcome.fixed} fixed, {outcome.skipped} skipped.</b> Each fix is in the edit trail.
                            {outcome.results.filter((r) => r.status === 'skipped').length > 0 && <ul className="mt-1 list-disc pl-5 text-amber-900">{outcome.results.filter((r) => r.status === 'skipped').map((r) => <li key={r.key}>{r.key.split(':')[2]}: {r.message}</li>)}</ul>}
                        </div>
                    )}
                    {data.counts.auto > 0 && !locked && <p className="mt-4 text-xs text-amber-800">Lock the group first to fix or repair.</p>}
                    {data.counts.auto > 0 && !review && (
                        <div className="mt-4 rounded-lg border border-green-200 bg-green-50/60 px-3 py-3 text-sm">
                            <p className="font-medium text-green-900">Review the ticked “safe to fix now” problems</p>
                            <p className="text-xs text-gray-600 mt-0.5">Nothing is saved yet. You will see each change (now → new) and why, tick the ones you checked, then confirm. Problems marked “review first” are not included: use Sync / Repair for those.</p>
                            <div className="mt-2"><Btn onClick={startReview} disabled={!locked || fixing || autoPicked.length === 0}>{fixing ? 'Preparing…' : `Review ${autoPicked.length} fix(es)`}</Btn></div>
                        </div>
                    )}
                    {review && (
                        <div className="mt-4 rounded-lg border border-violet-300 bg-violet-50 px-3 py-3 text-sm">
                            <p className="font-medium text-violet-900">Review before saving — nothing has been changed yet</p>
                            <ul className="mt-2 space-y-2">
                                {reviewItems.map((r) => (
                                    <li key={r.key} className={`rounded-lg border bg-white px-3 py-2 ${r.risk ? 'border-amber-300' : 'border-gray-200'}`}>
                                        <label className="flex items-start gap-2">
                                            <input type="checkbox" className="mt-1" checked={!!review.ok[r.key]} onChange={(e) => setReview({ ...review, ok: { ...review.ok, [r.key]: e.target.checked } })} />
                                            <span className="flex-1"><Chip>{ENTITY_LABEL[r.entity] ?? r.entity}</Chip> <b>{r.field}</b>: <span className="text-red-700">{show(r.current)}</span> → <span className="text-green-700">{show(r.expected)}</span>
                                                <span className="block text-xs text-gray-600">{r.message}</span>
                                                {r.riskNote && <span className="block text-xs text-amber-800">{r.riskNote}{r.risk === 'high' ? ' This one is not ticked for you because the system is less sure about it.' : ''}</span>}
                                            </span>
                                        </label>
                                    </li>
                                ))}
                            </ul>
                            {review.results.filter((r) => r.status === 'skipped').length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-amber-900">{review.results.filter((r) => r.status === 'skipped').map((r) => <li key={r.key}>{r.key.split(':')[2]}: {r.message}</li>)}</ul>}
                            <label className="mt-3 flex items-start gap-2 text-xs text-gray-800"><input type="checkbox" className="mt-0.5" checked={checkedAll} onChange={(e) => setCheckedAll(e.target.checked)} />I compared the ticked changes with the loan and its collection rows and they are correct.</label>
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                                <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={`What was wrong? (min ${MIN_REASON_LENGTH} characters)`} className="min-w-[260px] flex-1 border border-gray-300 rounded-lg px-2 py-1.5 text-gray-900" />
                                <Btn onClick={saveReviewed} disabled={!locked || fixing || accepted.length === 0 || !checkedAll || reason.trim().length < MIN_REASON_LENGTH}>{fixing ? 'Saving…' : `Save ${accepted.length} fix(es)`}</Btn>
                                <Btn variant="secondary" onClick={() => setReview(null)} disabled={fixing}>Cancel</Btn>
                            </div>
                        </div>
                    )}
                    {onRepair && Object.keys(ENTITY_LABEL).some((e) => byEntity(e).length > 0) && (
                        <div className="mt-4 flex flex-wrap items-center gap-2">
                            {Object.keys(ENTITY_LABEL).filter((e) => byEntity(e).length > 0).map((e) => (
                                <Btn key={e} onClick={() => repair(e)} disabled={!locked}>Repair {byEntity(e).length} on {ENTITY_LABEL[e].toLowerCase()}…</Btn>
                            ))}
                                                        <span className="text-xs text-gray-500 w-full">Repair opens the editor with these values filled in. You review, give a reason and confirm there; then use the loan sync “next step”.</span>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
