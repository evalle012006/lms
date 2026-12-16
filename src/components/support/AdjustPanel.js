// src/components/support/AdjustPanel.js
// Batch adjust: pick one or several fields, say how each changes (+ amount, − amount, or set to), choose which records,
// PREVIEW every before → after, tick what to save, give a reason, save. Used by the Manual Editor and the Bulk Manual Editor.
import React, { useMemo, useState } from 'react';
import { Btn } from '@/components/support/ui';
import { fetchWrapper } from '@/lib/fetch-wrapper';
import { getApiBaseUrl } from '@/lib/constants';
import { MIN_REASON_LENGTH } from '@/lib/support-edit-config';
import { adjustableFields, MAX_OPS } from '@/lib/support-adjust';

const api = (p) => getApiBaseUrl() + 'support/' + p;
const show = (v) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? (v.label ?? v.value ?? JSON.stringify(v)) : String(v));
const STATUS_STYLE = { ok: 'bg-green-100 text-green-800', warning: 'bg-amber-100 text-amber-800', error: 'bg-red-100 text-red-700', nochange: 'bg-gray-100 text-gray-600' };
const STATUS_TEXT = { ok: 'Ready', warning: 'Has warnings', error: 'Cannot save', nochange: 'No change' };
const LOAN_STATUSES = ['active', 'completed', 'pending', 'closed'];
const today = () => new Date().toISOString().slice(0, 10);

/**
 * entity: 'loans' | 'cashCollections'
 * scopes: [{ key, label, scope, needsDate?, needsStatus?, defaultDate? }]
 * locked / autoLock: the page's group lock state (Manual Editor: the user locks first; Bulk: each group is locked while it saves)
 */
const AdjustPanel = ({ entity, scopes, locked = false, autoLock = false, onDone, ticketRef, heading = 'Adjust fields by an amount' }) => {
    const fields = useMemo(() => adjustableFields(entity), [entity]);
    const byName = useMemo(() => Object.fromEntries(fields.map((f) => [f.name, f])), [fields]);
    const blank = () => ({ field: '', mode: 'add', value: '' });
    const [ops, setOps] = useState([blank()]);
    const [scopeKey, setScopeKey] = useState(scopes[0]?.key);
    const [date, setDate] = useState(scopes[0]?.defaultDate || today());
    const [statuses, setStatuses] = useState(['active']);
    const [preview, setPreview] = useState(null);
    const [picked, setPicked] = useState({});
    const [reason, setReason] = useState('');
    const [reviewed, setReviewed] = useState(false);
    const [ackWarn, setAckWarn] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const [outcome, setOutcome] = useState(null);
    const [asking, setAsking] = useState(false);   // the balances question (a collection amount changed)
    const [cascade, setCascade] = useState({ row: true, loan: true });
    const sc = scopes.find((s) => s.key === scopeKey) ?? scopes[0];
    const clearPreview = () => { setPreview(null); setPicked({}); setReviewed(false); setOutcome(null); };
    const setOp = (i, patch) => { setOps((o) => o.map((x, k) => (k === i ? { ...x, ...patch } : x))); clearPreview(); };
    const body = (extra = {}) => ({ entity, scope: sc.scope, ...(sc.needsDate ? { date } : {}), ...(sc.needsStatus ? { statuses } : {}), ops: ops.filter((o) => o.field).map((o) => ({ ...o })), ...extra });
    const opsReady = ops.some((o) => o.field) && ops.filter((o) => o.field).every((o) => o.value !== '' && o.value !== null);

    async function runPreview() {
        setBusy(true); setError(null); clearPreview();
        try {
            const res = await fetchWrapper.post(api('adjust'), body({ dryRun: true }));
            if (!res.success) { setError(res.message || 'Preview failed.'); return; }
            setPreview(res);
            setPicked(Object.fromEntries(res.preview.filter((r) => r.status === 'ok').map((r) => [r.id, true])));
        } catch (e) { setError(e?.message || 'Preview failed.'); } finally { setBusy(false); }
    }
    const chosen = (preview?.preview ?? []).filter((r) => picked[r.id] && (r.status === 'ok' || (r.status === 'warning' && ackWarn)));
    const reasonOk = reason.trim().length >= MIN_REASON_LENGTH;
    const lockOk = autoLock || locked;
    const canSave = chosen.length > 0 && reasonOk && reviewed && lockOk && !busy;

    const withEffects = chosen.filter((r) => r.effects?.row?.length);
    const latestOnes = withEffects.filter((r) => r.effects.latest && r.effects.loan?.length);
    const labelOf = (f) => byName[f]?.label ?? f;
    const clickSave = () => { if (withEffects.length) { setCascade({ row: true, loan: latestOnes.length > 0 }); setAsking(true); } else save(); };
    async function save() {
        setAsking(false);
        setBusy(true); setError(null);
        try {
            const seen = Object.fromEntries(chosen.map((r) => [r.id, r.seen]));
            const res = await fetchWrapper.post(api('adjust'), body({ ids: chosen.map((r) => r.id), seen, reason, reviewed: true, acknowledgeWarnings: ackWarn, autoLock, cascade, ticketRef: ticketRef || undefined }));
            if (!res.success) { setError(res.message || 'Save failed.'); return; }
            setOutcome(res); setPreview(null); setPicked({}); setReviewed(false);
            onDone?.(res);
        } catch (e) { setError(e?.message || 'Save failed.'); } finally { setBusy(false); }
    }

    const counts = preview?.counts ?? {};
    return (
        <section className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm space-y-3">
            <div>
                <h3 className="text-sm font-semibold text-gray-900">{heading}</h3>
                <p className="text-xs text-gray-600">Change one or more fields on the records you choose: add or subtract a fixed amount, or set a value. You see every before → after before anything is saved.</p>
            </div>

            <div className="space-y-2">
                {ops.map((o, i) => {
                    const f = byName[o.field];
                    return (
                        <div key={i} className="flex flex-wrap items-center gap-2">
                            <select value={o.field} onChange={(e) => setOp(i, { field: e.target.value, mode: byName[e.target.value]?.numeric ? o.mode : 'set', value: '' })} className="min-w-[200px] border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-gray-900 bg-white">
                                <option value="">Field…</option>
                                {fields.map((x) => <option key={x.name} value={x.name} disabled={ops.some((p, k) => k !== i && p.field === x.name)}>{x.label} ({x.name})</option>)}
                            </select>
                            <select value={o.mode} disabled={!f} onChange={(e) => setOp(i, { mode: e.target.value, value: '' })} className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-gray-900 bg-white">
                                {(!f || f.numeric) && <option value="add">+ Add</option>}
                                {(!f || f.numeric) && <option value="subtract">− Subtract</option>}
                                <option value="set">= Set to</option>
                            </select>
                            {f && o.mode === 'set' && f.type === 'enum' ? (
                                <select value={o.value} onChange={(e) => setOp(i, { value: e.target.value })} className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-gray-900 bg-white"><option value="">Pick…</option>{f.options.map((x) => <option key={x} value={x}>{x}</option>)}</select>
                            ) : f && o.mode === 'set' && f.type === 'bool' ? (
                                <select value={String(o.value)} onChange={(e) => setOp(i, { value: e.target.value })} className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-gray-900 bg-white"><option value="">Pick…</option><option value="true">Yes</option><option value="false">No</option></select>
                            ) : f && o.mode === 'set' && f.type === 'date' ? (
                                <input type="date" value={o.value ?? ''} onChange={(e) => setOp(i, { value: e.target.value })} className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-gray-900" />
                            ) : (
                                <input value={o.value ?? ''} inputMode={f?.numeric ? 'decimal' : 'text'} onChange={(e) => setOp(i, { value: e.target.value })} placeholder={f?.numeric ? (o.mode === 'set' ? 'New value' : 'Amount, e.g. 5') : 'Value'} className="w-36 border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-gray-900 tabular-nums" />
                            )}
                            {ops.length > 1 && <button className="text-xs text-red-700 hover:underline" onClick={() => { setOps((x) => x.filter((_, k) => k !== i)); clearPreview(); }}>remove</button>}
                        </div>
                    );
                })}
                {ops.length < MAX_OPS && <button className="text-sm text-primary-2 hover:underline" onClick={() => setOps((o) => [...o, blank()])}>+ Add another field</button>}
            </div>

            <div className="flex flex-wrap items-center gap-3 border-t border-gray-100 pt-3 text-sm text-gray-700">
                {scopes.length > 1 ? (
                    <label className="flex items-center gap-2"><span className="font-medium">Apply to</span>
                        <select value={scopeKey} onChange={(e) => { setScopeKey(e.target.value); clearPreview(); }} className="border border-gray-300 rounded-lg px-2 py-1.5 text-gray-900 bg-white">{scopes.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>
                    </label>
                ) : <span><span className="font-medium">Applies to</span> {sc?.label}</span>}
                {sc?.needsDate && <label className="flex items-center gap-2"><span className="font-medium">Day</span><input type="date" value={date} onChange={(e) => { setDate(e.target.value); clearPreview(); }} className="border border-gray-300 rounded-lg px-2 py-1.5 text-gray-900" /></label>}
                {sc?.needsStatus && <span className="flex items-center gap-2"><span className="font-medium">Loans that are</span>{LOAN_STATUSES.map((s) => <label key={s} className="flex items-center gap-1 capitalize"><input type="checkbox" checked={statuses.includes(s)} onChange={(e) => { setStatuses((a) => (e.target.checked ? [...a, s] : a.filter((x) => x !== s))); clearPreview(); }} />{s}</label>)}</span>}
                <Btn variant="outline" onClick={runPreview} disabled={busy || !opsReady}>{busy && !preview ? 'Checking…' : 'Preview changes'}</Btn>
            </div>

            {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            {outcome && (
                <div className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-900">
                    <b>{outcome.fixed} saved, {outcome.skipped} skipped.</b> Every change is in the edit trail (source “batch adjust”). Running balances on later rows and the loan are NOT recalculated: run Analyze afterwards.
                    {outcome.results.filter((r) => r.status === 'skipped').slice(0, 10).map((r) => <span key={r.id} className="block text-amber-900">• {r.message}</span>)}
                </div>
            )}

            {preview && (
                <div className="space-y-2">
                    <p className="text-sm text-gray-700">
                        <b>{preview.preview.length}</b> record(s){preview.truncated ? ` (first ${preview.preview.length} only: narrow the scope)` : ''}:
                        {' '}{Object.entries(counts).map(([k, n]) => `${n} ${STATUS_TEXT[k].toLowerCase()}`).join(', ')}.
                        <button className="ml-3 text-primary-2 hover:underline" onClick={() => setPicked(Object.fromEntries(preview.preview.filter((r) => r.status === 'ok' || (r.status === 'warning' && ackWarn)).map((r) => [r.id, true])))}>Select all ready</button>
                        <button className="ml-2 text-primary-2 hover:underline" onClick={() => setPicked({})}>None</button>
                    </p>
                    {preview.preview.length === 0 ? <p className="text-sm text-gray-500">No records found for this scope{sc?.needsDate ? ' on that day' : ''}.</p> : (
                        <div className="max-h-[420px] overflow-auto rounded-lg border border-gray-200">
                            <table className="w-full text-xs">
                                <thead className="sticky top-0 bg-gray-50 text-left text-gray-500"><tr><th className="p-2 w-8" /><th className="p-2">Record</th><th className="p-2">State</th><th className="p-2">What changes</th></tr></thead>
                                <tbody>
                                    {preview.preview.map((r) => {
                                        const selectable = r.status === 'ok' || (r.status === 'warning' && ackWarn);
                                        return (
                                            <tr key={r.id} className="border-t border-gray-100 align-top">
                                                <td className="p-2"><input type="checkbox" disabled={!selectable} checked={!!picked[r.id] && selectable} onChange={(e) => setPicked({ ...picked, [r.id]: e.target.checked })} /></td>
                                                <td className="p-2"><b className="text-gray-900">{r.label}</b><span className="block text-gray-500">{r.where}{r.when ? ` · ${r.when}` : ''}</span>{r.effects?.latest && <span className="mt-0.5 inline-block rounded bg-violet-100 px-1.5 py-0.5 text-[10px] text-violet-800" title="The newest saved collection of this loan: the loan carries its balances">LATEST ROW</span>}</td>
                                                <td className="p-2"><span className={`rounded-full px-2 py-0.5 ${STATUS_STYLE[r.status]}`}>{STATUS_TEXT[r.status]}</span></td>
                                                <td className="p-2 tabular-nums">
                                                    {r.changes.map((c) => <span key={c.field} className="block"><b>{byName[c.field]?.label ?? c.field}</b> <span className="text-red-700">{show(c.before)}</span> → <span className="text-green-700">{show(c.after)}</span></span>)}
                                                    {r.effects?.row?.length > 0 && <span className="mt-1 block rounded bg-gray-50 px-1.5 py-1 text-gray-700">If you confirm the balances: {r.effects.row.map((l) => <span key={l.field} className="block">row {labelOf(l.field)} <span className="text-red-700">{show(l.before)}</span> → <span className="text-green-700">{show(l.after)}</span></span>)}{r.effects.latest && r.effects.loan?.map((l) => <span key={'l' + l.field} className="block">loan {labelOf(l.field)} <span className="text-red-700">{show(l.before)}</span> → <span className="text-green-700">{show(l.after)}</span></span>)}</span>}
                                                    {r.historyUpdated && <span className="block text-[11px] text-gray-500">The row's history is updated too{r.historyUpdated.loan ? ' (and the loan\'s history, as this is its newest row)' : ''}.</span>}
                                                    {[...r.errors].map((m, i) => <span key={i} className="block text-red-700">{m}</span>)}
                                                    {r.warnings.map((m, i) => <span key={i} className="block text-amber-800">{m}</span>)}
                                                    {r.status === 'nochange' && <span className="text-gray-500">Already has this value.</span>}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                    {counts.warning > 0 && <label className="flex items-center gap-2 text-sm text-amber-900"><input type="checkbox" checked={ackWarn} onChange={(e) => { setAckWarn(e.target.checked); setPicked((p) => (e.target.checked ? p : Object.fromEntries(Object.entries(p).filter(([id]) => preview.preview.find((r) => r.id === id)?.status === 'ok')))); }} />I read the warnings: allow saving the records that have them.</label>}
                    {entity === 'cashCollections' && <p className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">Rows AFTER the changed day are never recalculated. Changing MCBU collection, CSF collection or Payment collection asks you whether to update this row's balances, and the loan when this is its newest row. Check the result with Analyze afterwards.</p>}
                    {entity === 'loans' && <p className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">Changing a loan does not change its saved collection rows. The next saved row will start from the new value.</p>}
                    {!lockOk && <p className="text-sm text-amber-900">Lock the group first (the bar above), then save.</p>}
                    <div className="flex flex-wrap items-center gap-3">
                        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={`Reason (min ${MIN_REASON_LENGTH} characters) — required`} className="flex-1 min-w-[220px] border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900" />
                        <label className="flex items-center gap-2 text-sm text-gray-800"><input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} />I compared the {chosen.length} ticked change(s)</label>
                        <Btn onClick={clickSave} disabled={!canSave}>{busy ? 'Saving…' : `Save ${chosen.length} record(s)`}</Btn>
                    </div>
                </div>
            )}
            {asking && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
                    <div className="w-full max-w-lg rounded-2xl border border-primary-3 bg-white p-5 text-sm shadow-2xl space-y-3">
                        <p className="text-base font-semibold text-gray-900">Update the balances too?</p>
                        <p className="text-gray-700">You are changing a collection amount on {withEffects.length} row(s). The row also stores the balances after that collection, and the loan carries the newest row's balances.</p>
                        <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={cascade.row} onChange={(e) => setCascade((c) => ({ row: e.target.checked, loan: e.target.checked ? c.loan : false }))} />
                            <span><b>Update the row's balances</b> ({[...new Set(withEffects.flatMap((r) => r.effects.row.map((l) => labelOf(l.field))))].join(', ')}) on {withEffects.length} row(s).<span className="block text-xs text-gray-500">Leave it off and only the collection amount changes, so the row will not add up.</span></span></label>
                        {latestOnes.length > 0 && <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" disabled={!cascade.row} checked={cascade.loan && cascade.row} onChange={(e) => setCascade((c) => ({ ...c, loan: e.target.checked }))} />
                            <span><b>Also update the loan</b> on the {latestOnes.length} row(s) that are the loan's newest collection.<span className="block text-xs text-gray-500">{withEffects.length - latestOnes.length > 0 ? `The other ${withEffects.length - latestOnes.length} row(s) are older days: only that day's record changes, not the loan.` : 'Every selected row is the newest of its loan.'}</span></span></label>}
                        {latestOnes.length === 0 && <p className="text-xs text-gray-600">None of these rows is the newest of its loan, so the loans are not touched.</p>}
                        <p className="text-xs text-amber-900">Rows after these days are not recalculated either way.</p>
                        <div className="flex gap-2 justify-end"><Btn variant="secondary" onClick={() => setAsking(false)}>Cancel</Btn><Btn onClick={save}>Confirm and save</Btn></div>
                    </div>
                </div>
            )}
        </section>
    );
};

export default AdjustPanel;
