// src/lib/support-adjust-service.js  (server only)
// Batch adjust: the same operations (add / subtract / set, one or several fields) on one record, one loan's rows, or every loan
// of a group / loan officer. Preview first (nothing saved), then apply through the normal validated + audited edit path.
// The server finds the records itself and recomputes every result from the current values.
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { ENTITIES, fetchFieldNames, MIN_REASON_LENGTH } from '@/lib/support-edit-config';
import { validateOps, planRecord, cascadeFor, loanCascade, COLLECTION_EFFECTS, HISTORY_FIELDS } from '@/lib/support-adjust';
import { prepareEdit, applyEdit } from '@/lib/support-edit-service';
import { ensureEditLock, groupIdsForRecord } from '@/lib/support-lock';

const LATEST_TYPE = createGraphType('cashCollections', '_id loanId dateAdded timeAdded')('latest');

const graph = new GraphProvider();
export const MAX_PREVIEW = 300;
export const MAX_APPLY = 200;
const CHUNK = 300;
const PARALLEL = 6;
const GROUP_TYPE = createGraphType('groups', '_id name branchId loanOfficerId')('groups');
const LOAN_TYPE = createGraphType('loans', '_id fullName groupId groupName slotNo status loanCycle')('loans');
const ROW_TYPE = createGraphType('cashCollections', '_id loanId fullName groupName slotNo dateAdded status draft')('rows');
const NOT_DRAFT = { _or: [{ draft: { _is_null: true } }, { draft: { _eq: false } }] };
const NOT_REJECTED = { _or: [{ status: { _is_null: true } }, { status: { _neq: 'reject' } }] };
export const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s ?? ''));
const chunks = (a, n = CHUNK) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
const LOAN_STATUSES = ['pending', 'active', 'completed', 'closed'];

async function pool(items, fn, size = PARALLEL) {
    const out = new Array(items.length); let i = 0;
    await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
    return out;
}

/** The group a scope covers. scope: { kind: 'loan'|'row'|'group', loanId?, rowId?, groupId? }. Batches are limited to ONE group. */
async function scopeGroups(scope) {
    if (scope.kind === 'group') {
        if (!scope.groupId) return { error: 'Pick a group.' };
        const gs = await graph.query(queryQl(GROUP_TYPE, { where: { _id: { _eq: scope.groupId } }, limit: 1 })).then((r) => r.data?.groups ?? []);
        return gs.length ? { groups: gs } : { error: 'Group not found.' };
    }
    return { error: 'A batch runs on one group (or one loan). Pick a group.' }; // never a loan officer or a whole branch
}

/** The records an adjustment would touch: [{ id, label, when, groupName }] */
export async function resolveTargets({ entity, scope, date, statuses }) {
    if (!scope || typeof scope !== 'object') return { error: 'Missing scope.' };
    if (entity === 'loans') {
        if (scope.kind === 'loan') {
            const l = await graph.query(queryQl(LOAN_TYPE, { where: { _id: { _eq: String(scope.loanId ?? '') } }, limit: 1 })).then((r) => r.data?.loans ?? []);
            return l.length ? { targets: l.map(loanTarget) } : { error: 'Loan not found.' };
        }
        const g = await scopeGroups(scope); if (g.error) return g;
        const st = (Array.isArray(statuses) && statuses.length ? statuses : ['active']).filter((s) => LOAN_STATUSES.includes(s));
        if (!st.length) return { error: 'Pick which loans (by status).' };
        const loans = await graph.query(queryQl(LOAN_TYPE, { where: { _and: [{ groupId: { _in: g.groups.map((x) => x._id) } }, { status: { _in: st } }] }, order_by: [{ groupName: 'asc' }, { slotNo: 'asc' }], limit: MAX_PREVIEW + 1 })).then((r) => r.data?.loans ?? []);
        return { targets: loans.map(loanTarget), truncated: loans.length > MAX_PREVIEW };
    }
    // cashCollections
    if (scope.kind === 'row') {
        const r = await graph.query(queryQl(ROW_TYPE, { where: { _id: { _eq: String(scope.rowId ?? '') } }, limit: 1 })).then((x) => x.data?.rows ?? []);
        return r.length ? { targets: r.map(rowTarget) } : { error: 'Collection row not found.' };
    }
    if (!isDay(date)) return { error: 'Pick the day of the collections.' };
    let loanIds;
    if (scope.kind === 'loan') loanIds = [String(scope.loanId ?? '')];
    else {
        const g = await scopeGroups(scope); if (g.error) return g;
        const loans = await graph.query(queryQl(LOAN_TYPE, { where: { groupId: { _in: g.groups.map((x) => x._id) } }, limit: 10000 })).then((r) => r.data?.loans ?? []);
        loanIds = loans.map((l) => l._id);
    }
    const rows = [];
    for (const part of chunks(loanIds)) {
        rows.push(...await graph.query(queryQl(ROW_TYPE, { where: { _and: [{ loanId: { _in: part } }, { dateAdded: { _eq: date } }, NOT_DRAFT, NOT_REJECTED] } })).then((r) => r.data?.rows ?? []));
        if (rows.length > MAX_PREVIEW) break;
    }
    rows.sort((a, b) => String(a.groupName).localeCompare(String(b.groupName)) || Number(a.slotNo) - Number(b.slotNo));
    return { targets: rows.slice(0, MAX_PREVIEW).map(rowTarget), truncated: rows.length > MAX_PREVIEW };
}
const loanTarget = (l) => ({ id: l._id, label: l.fullName, where: `${l.groupName ?? ''}${l.slotNo != null ? ` · slot ${l.slotNo}` : ''}`, when: `${l.status}${l.loanCycle != null ? ` · cycle ${l.loanCycle}` : ''}` });
const rowTarget = (r) => ({ id: r._id, label: r.fullName, where: `${r.groupName ?? ''}${r.slotNo != null ? ` · slot ${r.slotNo}` : ''}`, when: String(r.dateAdded ?? '').slice(0, 10) });

/** Each loan's newest saved (not draft, not rejected) collection row: only that row's balances are the loan's balances. */
async function loadLatestRows(loanIds) {
    const out = {};
    for (const part of chunks(loanIds)) {
        const rows = await graph.query(queryQl(LATEST_TYPE, { where: { _and: [{ loanId: { _in: part } }, NOT_DRAFT, NOT_REJECTED] }, distinct_on: ['loanId'], order_by: [{ loanId: 'asc' }, { dateAdded: 'desc' }, { timeAdded: 'desc' }] })).then((r) => r.data?.latest ?? []);
        rows.forEach((r) => { out[r.loanId] = r; });
    }
    return out;
}

async function loadBefore(entity, ids) {
    const type = createGraphType(ENTITIES[entity].table, fetchFieldNames(entity).join(' '))('rec');
    const out = {};
    for (const part of chunks(ids)) (await graph.query(queryQl(type, { where: { _id: { _in: part } } })).then((r) => r.data?.rec ?? [])).forEach((x) => { out[x._id] = x; });
    return out;
}

/**
 * Preview (dryRun) or apply.
 * body: { entity, scope, date?, statuses?, ops, ids?, seen?, reason?, ticketRef?, dryRun?, reviewed?, acknowledgeWarnings?, autoLock? }
 * `ids` (apply) is the ticked subset of the preview; the server re-resolves the scope and keeps only ids still inside it.
 */
export async function runAdjust({ req, res, user, body }) {
    const { entity, scope, date, statuses, ids, seen, reason, ticketRef, dryRun, reviewed, acknowledgeWarnings, autoLock } = body;
    // changing a collection amount: also update the row's own balances (mcbu / csf / loanBalance), and, for the loan's newest row, the loan
    const opts = { row: body.cascade?.row !== false, loan: body.cascade?.loan !== false };
    const v = validateOps(entity, body.ops);
    if (!v.ok) return { error: v.error };
    const found = await resolveTargets({ entity, scope, date, statuses });
    if (found.error) return { error: found.error };
    let targets = found.targets;
    if (!dryRun) {
        if (reviewed !== true) return { error: 'Review the preview and tick the confirmation first.' };
        if (typeof reason !== 'string' || reason.trim().length < MIN_REASON_LENGTH) return { error: `A reason of at least ${MIN_REASON_LENGTH} characters is required.` };
        if (!Array.isArray(ids) || !ids.length) return { error: 'Tick at least one record.' };
        if (ids.length > MAX_APPLY) return { error: `Apply at most ${MAX_APPLY} records at a time.` };
        const want = new Set(ids); targets = targets.filter((t) => want.has(t.id));
        if (!targets.length) return { error: 'None of the selected records are in this scope any more. Preview again.' };
    }
    const befores = await loadBefore(entity, targets.map((t) => t.id));
    const withEffects = entity === 'cashCollections' && v.ops.some((o) => COLLECTION_EFFECTS[o.field]);
    const loanIds = withEffects ? [...new Set(Object.values(befores).map((b) => b.loanId).filter(Boolean))] : [];
    const [latestRows, loansById] = withEffects ? await Promise.all([loadLatestRows(loanIds), loadBefore('loans', loanIds)]) : [{}, {}];
    const prepared = await pool(targets, async (t) => {
        const before = befores[t.id];
        if (!before) return { t, error: 'Record not found.' };
        const plan = planRecord(entity, before, v.ops);
        if (plan.problems.length) return { t, before, problems: plan.problems };
        if (!Object.keys(plan.proposed).length) return { t, before, nochange: true };
        let proposed = plan.proposed; let effects = null; const problems = []; let loanEdit = null;
        if (withEffects) {
            const c = cascadeFor(before, plan.proposed);
            const latest = !!before.loanId && latestRows[before.loanId]?._id === before._id;
            const loan = loansById[before.loanId];
            const lc = latest && loan ? loanCascade(loan, c.lines) : { lines: [], problems: [] };
            effects = { row: c.lines, loan: latest ? lc.lines : null, latest };
            if (opts.row) { proposed = { ...proposed, ...Object.fromEntries(c.lines.map((l) => [l.field, l.after])) }; problems.push(...c.problems); }
            if (opts.row && opts.loan && latest && lc.lines.length) { loanEdit = { loan, lines: lc.lines }; problems.push(...lc.problems); }
        }
        if (problems.length) return { t, before, problems, effects };
        const p = await prepareEdit({ entity, id: t.id, proposed, expected: seen?.[t.id], preloaded: before });
        if (p.error) return { t, before, error: p.error, stale: !!p.stale, effects };
        let lp = null;
        if (loanEdit) {
            lp = await prepareEdit({ entity: 'loans', id: loanEdit.loan._id, proposed: Object.fromEntries(loanEdit.lines.map((l) => [l.field, l.after])), preloaded: loanEdit.loan });
            if (lp.error) return { t, before, error: `Loan: ${lp.error}`, effects };
        }
        return { t, before, p, lp, effects };
    });
    const view = prepared.map((x) => {
        const changes = x.p?.changes ?? [];
        const errors = x.p?.validation?.errors?.map((e) => e.message) ?? []; const warnings = x.p?.validation?.warnings?.map((w) => w.message) ?? [];
        const status = x.error ? 'error' : x.problems?.length ? 'error' : x.nochange || (x.p && !changes.length) ? 'nochange' : errors.length ? 'error' : warnings.length ? 'warning' : 'ok';
        const loanErrors = x.lp?.validation?.errors?.map((e) => `Loan: ${e.message}`) ?? []; const loanWarnings = x.lp?.validation?.warnings?.map((w) => `Loan: ${w.message}`) ?? [];
        const seenFields = [...v.ops.map((o) => o.field), ...(x.effects?.row ?? []).map((l) => l.field)];
        const touchesHistory = entity === 'cashCollections' && changes.some((c) => HISTORY_FIELDS.includes(c.field));
        const st = loanErrors.length ? 'error' : status === 'ok' && loanWarnings.length ? 'warning' : status;
        return { ...x.t, status: st, changes, loanChanges: x.lp?.changes ?? [], effects: x.effects ?? null, historyUpdated: touchesHistory ? { row: true, loan: !!x.effects?.latest } : null, errors: [...(x.error ? [x.error] : []), ...(x.problems ?? []), ...errors, ...loanErrors], warnings: [...warnings, ...loanWarnings], seen: Object.fromEntries(seenFields.map((f) => [f, x.before?.[f] ?? null])) };
    });
    if (dryRun) return { preview: view, truncated: !!found.truncated, ops: v.ops, counts: count(view) };

    // apply: records with errors never save; records with warnings only when the user read them
    const toApply = prepared.filter((x, i) => ['ok', 'warning'].includes(view[i].status) && (view[i].status === 'ok' || acknowledgeWarnings === true));
    const lockGroups = (await Promise.all(toApply.map((x) => groupIdsForRecord(entity, x.before)))).flat();
    const lock = await ensureEditLock({ groupIds: lockGroups, user, res, reason: `Batch adjust ${entity}`, autoLock: autoLock === true });
    if (lock.message) return { error: lock.message, needsLock: !!lock.needsLock };
    const fixFields = Object.fromEntries(v.ops.map((o) => [o.field, { rule: `adjust.${o.mode}`, suggested: null }]));
    const results = [];
    for (let i = 0; i < prepared.length; i++) {
        const x = prepared[i]; const w = view[i];
        if (!toApply.includes(x)) { results.push({ id: w.id, status: 'skipped', message: w.status === 'nochange' ? 'Nothing to change.' : w.status === 'warning' ? 'Has warnings (tick “save the ones with warnings” to include them).' : w.errors.join(' ') || 'Skipped.' }); continue; }
        try {
            const r = await applyEdit({
                req, user, entity, id: x.t.id, prepared: x.p, reason: `${reason.trim()} [batch adjust]`, ticketRef: ticketRef || null, acknowledgedWarnings: w.warnings.length > 0,
                fix: { source: 'batch-adjust', fields: Object.fromEntries(x.p.changes.map((c) => [c.field, { rule: fixFields[c.field]?.rule ?? 'adjust', suggested: c.after }])) },
            });
            let loanFixed = false;
            if (x.lp && x.lp.changes.length) {
                await applyEdit({ req, user, entity: 'loans', id: x.lp.before._id, prepared: x.lp, reason: `${reason.trim()} [batch adjust: follows the collection of ${w.when}]`, ticketRef: ticketRef || null, acknowledgedWarnings: w.warnings.length > 0, fix: { source: 'batch-adjust', fields: Object.fromEntries(x.lp.changes.map((c) => [c.field, { rule: 'adjust.cascade', suggested: c.after }])) } });
                loanFixed = true;
            }
            results.push({ id: w.id, status: 'fixed', editId: r.editId, loanUpdated: loanFixed });
        } catch (e) { results.push({ id: w.id, status: 'skipped', message: e?.message || 'Could not save.' }); }
    }
    return { results, loansUpdated: results.filter((r) => r.loanUpdated).length, fixed: results.filter((r) => r.status === 'fixed').length, skipped: results.filter((r) => r.status === 'skipped').length };
}
const count = (view) => view.reduce((m, r) => { m[r.status] = (m[r.status] ?? 0) + 1; return m; }, {});
