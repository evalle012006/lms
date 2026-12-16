// src/pages/support/bulk-check/index.js
// Bulk check: pick ONE kind of check and a branch, scan (read-only), review the list, and apply the single-field fixes.
// MCBU interest: continuity and loan-interest findings are fixable per row; an interest AMOUNT difference is list-only. Applying goes through the normal validated + audited edit path (see api/v2/support/bulk-apply).
import React, { useEffect, useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import { useRouter } from 'next/router';
import moment from 'moment';
import Layout from '@/components/Layout';
import Spinner from '@/components/Spinner';
import { Btn, Chip } from '@/components/support/ui';
import SupportTabs from '@/components/support/SupportTabs';
import GroupLockBar from '@/components/support/GroupLockBar';
import AdjustPanel from '@/components/support/AdjustPanel';
import SearchSelect from '@/components/support/SearchSelect';
import { fetchWrapper } from '@/lib/fetch-wrapper';
import { getApiBaseUrl } from '@/lib/constants';
import { canUseSupportEditor, MIN_REASON_LENGTH } from '@/lib/support-edit-config';
import { BULK_CHECKS } from '@/lib/support-bulk-checks';

const api = (p) => getApiBaseUrl() + 'support/' + p;
const show = (v) => (v === null || v === undefined || v === '' ? '—' : String(v));
const SEV = { error: 'text-red-700', warning: 'text-amber-800', info: 'text-gray-600' };
const ENTITY = { loans: 'Loan', client: 'Client', cashCollections: 'Collection' };
const TABLE = { loans: 'loans', client: 'client', cashCollections: 'cashCollections' };
// every database change a finding will make: the row itself, plus companion edits (e.g. the loan's MCBU)
const changesOf = (f) => [f, ...(f.also ?? [])].map((c) => ({ table: TABLE[c.entity] ?? c.entity, label: ENTITY[c.entity] ?? c.entity, field: c.field, current: c.current, expected: c.expected }));

const BulkCheckPage = () => {
    const currentUser = useSelector((s) => s.user.data);
    const router = useRouter();
    const [check, setCheck] = useState('loan-name');
    const [q, setQ] = useState('');
    const [branches, setBranches] = useState(null);
    const [branch, setBranch] = useState(null);
    const [los, setLos] = useState([]);      // loan officers of the branch
    const [loId, setLoId] = useState('');
    const [groups, setGroups] = useState([]); // groups of the selected loan officer
    const [groupId, setGroupId] = useState('');
    const [from, setFrom] = useState(moment().subtract(1, 'days').format('YYYY-MM-DD'));
    const [to, setTo] = useState(moment().format('YYYY-MM-DD'));
    const [scanning, setScanning] = useState(false);
    const [result, setResult] = useState(null);
    const [picked, setPicked] = useState({});
    const [reason, setReason] = useState('');
    const [applying, setApplying] = useState(false);
    const [outcome, setOutcome] = useState(null);
    const [error, setError] = useState(null);
    const [ruleFilter, setRuleFilter] = useState('');
    const [confirming, setConfirming] = useState(false);
    const [mode, setMode] = useState('scan');          // 'scan' (find one kind of problem) | 'batch' (change fields on many loans / rows)
    const [adjEntity, setAdjEntity] = useState('loans');
    const batch = mode === 'batch';

    useEffect(() => { if (currentUser && !canUseSupportEditor(currentUser)) router.replace('/'); }, [currentUser, router]);
    const def = BULK_CHECKS[check];

    const [searchingBranch, setSearchingBranch] = useState(false);
    async function searchBranches() {
        if (q.trim().length < 2 || searchingBranch) return;
        setSearchingBranch(true); setBranches(null); setError(null);
        try {
            const res = await fetchWrapper.get(api('browse') + '?q=' + encodeURIComponent(q.trim()));
            setBranches(res?.branches ?? []);
        } catch (e) { setError(e?.message || 'Search failed.'); } finally { setSearchingBranch(false); }
    }
    const loName = (u) => `${u.lastName ?? ''}, ${u.firstName ?? ''}`.replace(/^, |, $/g, '') || u.email;
    // narrowing: branch -> (optional) loan officer -> (optional) group, so a scan can be one group
    useEffect(() => {
        setLoId(''); setGroupId(''); setGroups([]); setLos([]);
        if (!branch) return;
        fetchWrapper.get(api('browse') + '?level=branch&branchId=' + encodeURIComponent(branch._id)).then((res) => setLos(res?.items ?? [])).catch(() => setLos([]));
    }, [branch]);
    useEffect(() => {
        setGroupId(''); setGroups([]);
        if (!loId) return;
        fetchWrapper.get(api('browse') + '?level=lo&loId=' + encodeURIComponent(loId)).then((res) => setGroups(res?.items ?? [])).catch(() => setGroups([]));
    }, [loId]);
    const scopeLabel = groupId ? (groups.find((g) => g._id === groupId)?.name ?? 'group') : loId ? (loName(los.find((u) => u._id === loId) ?? {}) || 'loan officer') : null;

    async function runScan() {
        if (!branch) return;
        setScanning(true); setError(null); setResult(null); setOutcome(null); setPicked({});
        try {
            const qs = new URLSearchParams({ check, branchId: branch._id, ...(loId ? { loId } : {}), ...(groupId ? { groupId } : {}), ...(def.needsDates ? { from, to } : {}) });
            const res = await fetchWrapper.get(api('bulk-scan') + '?' + qs.toString());
            if (!res.success) { setError(res.message || 'Scan failed.'); return; }
            setResult(res);
            setPicked(Object.fromEntries(res.findings.filter((f) => f.fixable && !f.review).map((f) => [f.key, true])));
        } catch (e) { setError(e?.message || 'Scan failed.'); } finally { setScanning(false); }
    }
    const chosen = useMemo(() => (result?.findings ?? []).filter((f) => f.fixable && picked[f.key]), [result, picked]);
    async function apply(list) {
        setApplying(true); setError(null);
        try {
            const res = await fetchWrapper.post(api('bulk-apply'), { check, reason, items: list.map((f) => ({ key: f.key, entity: f.entity, id: f.id, field: f.field, current: f.current, expected: f.expected, rowId: f.rowId, rule: f.rule })) });
            if (!res.success) { setError(res.message || 'Apply failed.'); return; }
            setOutcome(res);
            const fixed = new Set(res.results.filter((r) => r.status === 'fixed').map((r) => r.key));
            setResult((r) => ({ ...r, findings: r.findings.filter((f) => !fixed.has(f.key)) }));
            setPicked({}); setConfirming(false);
        } catch (e) { setError(e?.message || 'Apply failed.'); } finally { setApplying(false); }
    }

    if (currentUser && !canUseSupportEditor(currentUser)) return null;
    const skipped = (outcome?.results ?? []).filter((r) => r.status === 'skipped');
    const reasonOk = reason.trim().length >= MIN_REASON_LENGTH;
    const canApply = chosen.length > 0 && reasonOk && !applying;
    const ruleOf = (f) => f.rule ?? `${f.entity}.${f.field}`;
    const RULE_NAMES = { 'mcbuInterest.mcbu-continuity': 'MCBU not following previous row', 'loans.mcbuInterest.row-mismatch': 'Loan interest record', 'mcbuInterest.amount-differs': 'Interest amount', 'mcbuInterest.on-offset': 'Interest on offset', 'mcbuInterest.on-draft': 'Interest on draft', 'mcbuInterest.below-minimum': 'MCBU below minimum', 'mcbuInterest.collection-not-x5': 'Collection not ×5', 'fees.row-vs-loan': 'Release row differs from the loan', 'fees.loan-vs-rules': 'Loan differs from fee rules (list only)', 'fees.no-row': 'Loan without a collection row' };
    const ruleName = (r) => RULE_NAMES[r] ?? r;
    const ruleCounts = Object.entries((result?.findings ?? []).reduce((m, f) => { m[ruleOf(f)] = (m[ruleOf(f)] ?? 0) + 1; return m; }, {}));
    const shown = (result?.findings ?? []).filter((f) => !ruleFilter || ruleOf(f) === ruleFilter);
    const cards = (() => { const m = new Map(); shown.forEach((f) => { const id = f.rowId ?? f.id; if (!m.has(id)) m.set(id, { id, who: f.who, when: f.when, where: f.where, items: [] }); m.get(id).items.push(f); }); return [...m.values()]; })();
    const keyed = Object.fromEntries((result?.findings ?? []).map((f) => [f.key, f]));

    return (
        <Layout>
            <div className="w-full max-w-[1700px] mx-auto space-y-4">
                <SupportTabs />
                <h1 className="text-2xl font-semibold tracking-tight text-gray-900">Bulk Manual Editor</h1>
                <section className="rounded-xl border border-gray-200 bg-white shadow-sm p-4 lg:p-5 space-y-4">
                    <div className="flex flex-wrap gap-1 border-b border-gray-200">
                        {[['scan', 'Find and fix a problem'], ['batch', 'Change fields in a batch']].map(([k, label]) => (
                            <button key={k} onClick={() => { setMode(k); setResult(null); setOutcome(null); setError(null); }} className={`px-4 py-2 text-sm font-medium -mb-px border-b-2 ${mode === k ? 'border-primary-1 text-primary-2' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>{label}</button>
                        ))}
                    </div>
                    {batch && <p className="text-sm text-gray-600">Pick a loan officer and <b>one group</b>, choose loans or collections, then set what changes on <b>any field</b>: add or subtract an amount, or set a value, on several fields at once. You preview every record before saving.</p>}
                    {!batch && <div>
                        <label className="text-sm font-medium text-gray-700">1. What do you want to check?</label>
                        <div className="mt-2 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                            {Object.entries(BULK_CHECKS).map(([k, d]) => (
                                <label key={k} className={`flex items-start gap-2 rounded-lg border p-2.5 text-sm cursor-pointer ${check === k ? 'border-primary-1 bg-primary-4/20' : 'border-gray-200'}`}>
                                    <input type="radio" name="check" className="mt-1" checked={check === k} onChange={() => { setCheck(k); setResult(null); setOutcome(null); }} />
                                    <span><b className="text-gray-900">{d.label}</b>{!d.fixable && <span className="ml-2 text-xs text-gray-500">(list only)</span>}<span className="block text-xs text-gray-600 mt-0.5">{d.hint}</span></span>
                                </label>
                            ))}
                        </div>
                    </div>}
                    <div>
                        <label className="text-sm font-medium text-gray-700">{batch ? '1' : '2'}. Branch, loan officer and group</label>
                        {branch ? (
                            <p className="mt-1 text-sm"><Chip>{branch.name}</Chip> <button className="ml-2 text-primary-2 hover:underline" onClick={() => { setBranch(null); setResult(null); }}>change</button></p>
                        ) : (
                            <div className="mt-1">
                                <div className="flex gap-2">
                                    <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && searchBranches()} placeholder="Search a branch name or code" className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900" />
                                    <Btn variant="secondary" onClick={searchBranches} disabled={q.trim().length < 2 || searchingBranch}>{searchingBranch ? 'Searching…' : 'Search'}</Btn>
                                </div>
                                {searchingBranch && <div className="mt-2"><Spinner /></div>}
                                {branches && <ul className="mt-2 flex flex-wrap gap-2">{branches.length === 0 ? <li className="text-sm text-gray-500">No branch found.</li> : branches.map((b) => <li key={b._id}><button onClick={() => { setBranch(b); setBranches(null); }} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm hover:bg-primary-4/30">{b.name}{b.code ? ` (${b.code})` : ''}</button></li>)}</ul>}
                            </div>
                        )}
                    </div>
                    {branch && (
                        <div className="grid gap-3 md:grid-cols-2">
                            <div>
                                <label className="text-sm font-medium text-gray-700">Loan officer <span className="font-normal text-gray-500">{batch ? '(used to find the group)' : def.requiresLo ? '(required for this check: it runs one loan officer at a time)' : '(optional — leave empty for the whole branch)'}</span></label>
                                <SearchSelect value={loId} onChange={(v) => { setLoId(v); setResult(null); }} placeholder="All loan officers"
                                    options={[...(def.requiresLo || batch ? [] : [{ value: '', label: 'All loan officers' }]), ...los.map((u) => ({ value: u._id, label: `${loName(u)}${u.loNo ? ` · LO ${u.loNo}` : ''}${u.total !== undefined ? ` · ${u.total} loans` : ''}` }))]} />
                            </div>
                            <div>
                                <label className="text-sm font-medium text-gray-700">Group <span className="font-normal text-gray-500">(optional)</span></label>
                                <SearchSelect value={groupId} onChange={(v) => { setGroupId(v); setResult(null); }} isDisabled={!loId} placeholder={loId ? 'All groups of this loan officer' : 'Pick a loan officer first'}
                                    options={[{ value: '', label: 'All groups of this loan officer' }, ...groups.map((g) => ({ value: g._id, label: `${g.name || `Group ${g.groupNo}`}${g.occurence ? ` · ${g.occurence}` : ''}${g.total !== undefined ? ` · ${g.total} loans` : ''}` }))]} />
                            </div>
                        </div>
                    )}
                    {!batch && def.needsDates && (
                        <div className="flex flex-wrap items-center gap-2 text-sm text-gray-700">
                            <span className="font-medium">3. Dates</span>
                            <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="border border-gray-300 rounded-lg px-2 py-1.5 text-gray-900" />
                            <span>to</span>
                            <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="border border-gray-300 rounded-lg px-2 py-1.5 text-gray-900" />
                            <span className="text-xs text-gray-500">up to 62 days</span>
                        </div>
                    )}
                    {!batch && <Btn onClick={runScan} disabled={!branch || scanning || (def.requiresLo && !loId && !groupId)}>{scanning ? 'Scanning…' : 'Scan (read-only)'}</Btn>}
                </section>

                {batch && branch && !groupId && <p className="rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm text-gray-700">Pick a loan officer, then <b>one group</b>, to continue. A batch runs on one group at a time, never a whole loan officer or branch.</p>}
                {batch && branch && groupId && (
                    <>
                        <section className="rounded-xl border border-gray-200 bg-white shadow-sm p-4 flex flex-wrap items-center gap-4 text-sm text-gray-800">
                            <span className="font-medium">2. What do you want to change?</span>
                            {[['loans', 'Loans (the loan record)'], ['cashCollections', 'Collections (rows of one day)']].map(([k, label]) => (
                                <label key={k} className="flex items-center gap-2"><input type="radio" name="adjEntity" checked={adjEntity === k} onChange={() => setAdjEntity(k)} />{label}</label>
                            ))}
                        </section>
                        <GroupLockBar groupId={groupId} />
                        <AdjustPanel
                            key={`${adjEntity}:${loId}:${groupId}`}
                            entity={adjEntity}
                            autoLock
                            heading="3. Fields to change"
                            scopes={[{ key: 's', label: `Every ${adjEntity === 'loans' ? 'loan' : 'loan\'s collection'} in ${scopeLabel}`, scope: { kind: 'group', groupId }, needsDate: adjEntity === 'cashCollections', needsStatus: adjEntity === 'loans', defaultDate: moment().format('YYYY-MM-DD') }]}
                        />
                    </>
                )}

                {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
                {scanning && <Spinner />}

                {outcome && (
                    <section className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-900">
                        <b>{outcome.fixed} fixed, {outcome.skipped} skipped.</b> Every fix is in the edit trail (source “Bulk check fix”).
                        {skipped.length > 0 && <ul className="mt-2 list-disc pl-5 text-amber-900">{skipped.slice(0, 20).map((s) => <li key={s.key}>{keyed[s.key]?.label ?? s.key}: {s.message}</li>)}{skipped.length > 20 && <li>…and {skipped.length - 20} more</li>}</ul>}
                    </section>
                )}

                {result && def.fixable && (groupId
                    ? <GroupLockBar groupId={groupId} />
                    : <p className="rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm text-gray-700">No single group selected: each group is locked automatically while its fixes save, and released right after. Pick a group above if you want to lock it yourself first.</p>)}

                {result && (
                    <section className="rounded-xl border border-gray-200 bg-white shadow-sm p-4 lg:p-5">
                        <p className="text-sm text-gray-700 mb-3">
                            Scanned <b>{result.scanned}</b> {def.unit ?? (def.needsDates ? 'collection rows' : 'loans')} in <b>{branch?.name}{scopeLabel ? ` › ${scopeLabel}` : ''}</b>: <b>{result.total}</b> finding(s) on <b>{cards.length}</b> record(s){result.total > result.findings.length + (outcome?.fixed ?? 0) ? ' (showing the first ' + result.findings.length + ')' : ''}.
                            {result.truncated && <span className="text-amber-800"> The branch is larger than the scan limit, so this is not everything — narrow the dates or run again after fixing.</span>}
                        </p>
                        {result.findings.length === 0 ? <p className="text-sm text-green-700">Nothing to fix.</p> : (
                            <>
                                <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
                                    <button onClick={() => setRuleFilter('')} className={`rounded-full border px-3 py-1 ${!ruleFilter ? 'border-primary-1 bg-primary-4/30 text-gray-900' : 'border-gray-300 text-gray-700'}`}>All ({result.findings.length})</button>
                                    {ruleCounts.map(([r, n]) => <button key={r} onClick={() => setRuleFilter(r)} className={`rounded-full border px-3 py-1 ${ruleFilter === r ? 'border-primary-1 bg-primary-4/30 text-gray-900' : 'border-gray-300 text-gray-700'}`}>{ruleName(r)} ({n})</button>)}
                                    {def.fixable && <>
                                        <span className="mx-1 text-gray-300">|</span>
                                        <button className="text-primary-2 hover:underline" onClick={() => setPicked(Object.fromEntries(shown.filter((f) => f.fixable).map((f) => [f.key, true])))}>Select all shown</button>
                                        <button className="text-primary-2 hover:underline" onClick={() => setPicked({})}>Select none</button>
                                    </>}
                                </div>
                                <ul className="space-y-2">
                                    {cards.map((c) => (
                                        <li key={c.id} className="rounded-lg border border-gray-200 p-3">
                                            <div className="flex flex-wrap items-baseline gap-x-3 text-sm">
                                                <b className="text-gray-900">{c.who || c.items[0].label}</b>
                                                {c.when && <span className="text-gray-600">{c.when}</span>}
                                                {c.where && <span className="text-gray-500">{c.where}</span>}
                                            </div>
                                            <ul className="mt-2 space-y-1.5">
                                                {c.items.map((f) => (
                                                    <li key={f.key} className="flex items-start gap-2 text-sm">
                                                        {def.fixable && <input type="checkbox" className="mt-1" disabled={!f.fixable} checked={!!picked[f.key]} onChange={(e) => setPicked({ ...picked, [f.key]: e.target.checked })} />}
                                                        <div className="flex-1 min-w-0">
                                                            <span className={SEV[f.severity] ?? ''}>{f.short || f.message}</span>
                                                            <span className="ml-2 tabular-nums"><span className="text-red-700">{show(f.current)}</span> → <span className="text-green-700">{show(f.expected)}</span></span>
                                                            {f.detail && <span className="block text-xs text-gray-500">{f.detail}</span>}
                                                            {f.fixable && (
                                                                <span className="mt-1 block rounded bg-gray-50 px-2 py-1 text-xs text-gray-700">
                                                                    <b>Will change:</b>
                                                                    {changesOf(f).map((c, i) => <span key={i} className="block tabular-nums">{c.label} (<code>{c.table}</code>) · <b>{c.field}</b> <span className="text-red-700">{show(c.current)}</span> → <span className="text-green-700">{show(c.expected)}</span></span>)}
                                                                </span>
                                                            )}
                                                            {!f.fixable && f.notFixableWhy && <span className="block text-xs text-gray-500">{f.notFixableWhy}</span>}
                                                        </div>
                                                        {f.fixable && <Btn variant="secondary" disabled={!reasonOk || applying} onClick={() => apply([f])}>Fix this</Btn>}
                                                    </li>
                                                ))}
                                            </ul>
                                        </li>
                                    ))}
                                </ul>
                                {!def.fixable && <p className="mt-3 text-xs text-gray-500">List only. {def.other ? 'Open the record in Support Tools > Other transactions to correct it.' : 'Open each client in the Transaction Editor and use Analyze → Repair to review and fix.'}</p>}
                            </>
                        )}
                    </section>
                )}
            </div>
            {result && def.fixable && result.findings.length > 0 && (
                <div className="sticky bottom-0 z-20 border-t border-gray-200 bg-white shadow-[0_-2px_8px_rgba(0,0,0,0.06)]">
                    <div className="max-w-7xl mx-auto p-3 lg:px-6 flex flex-wrap items-center gap-3">
                        <span className="text-sm font-medium text-gray-900">{chosen.length} selected</span>
                        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={`Reason (min ${MIN_REASON_LENGTH} characters) — required`} className="flex-1 min-w-[220px] border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900" />
                        {!confirming ? <Btn onClick={() => setConfirming(true)} disabled={!canApply}>Review &amp; apply</Btn> : (
                            <>
                                <span className="text-xs text-violet-900">Saves {chosen.length} fix(es) for real: {Object.entries(chosen.flatMap(changesOf).reduce((m, c) => { m[c.table] = (m[c.table] ?? 0) + 1; return m; }, {})).map(([t, n]) => `${n} on ${t}`).join(', ')}. Each is audited; groups are locked while they save.</span>
                                <Btn onClick={() => apply(chosen)} disabled={!canApply}>{applying ? 'Applying…' : 'Confirm'}</Btn>
                                <Btn variant="secondary" onClick={() => setConfirming(false)}>Cancel</Btn>
                            </>
                        )}
                    </div>
                </div>
            )}
        </Layout>
    );
};

export default BulkCheckPage;
