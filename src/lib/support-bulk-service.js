// src/lib/support-bulk-service.js  (server only)
// Bulk check: scan a branch for ONE kind of problem (read-only) and apply the single-field fixes through the normal,
// validated, audited edit path. The scan scope is a branch: loans/rows are found by branchId OR by the branch's groups,
// so records whose branchId is wrong but whose group is right are still found. (Records wrong on BOTH are not.)
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { findGroups } from '@/lib/graph.functions';
import { FEE_FIELDS, evalLoanFees } from '@/lib/support-loan-fees';
import { BULK_CHECKS, evalFundTransfers, evalClientTransfers, evalManagementBalance, evalLoanNames, evalLoanIds, evalClientIds, evalRowIds, evalMcbuInterest, isAllowedFix } from '@/lib/support-bulk-checks';
import { DEFAULT_RATE } from '@/lib/support-mcbu-interest';
import { prepareEdit, applyEdit, loadRecord } from '@/lib/support-edit-service';
import { getGroupLock, acquireGroupLock, releaseGroupLock } from '@/lib/support-lock';
import { MIN_REASON_LENGTH } from '@/lib/support-edit-config';

const graph = new GraphProvider();
export const MAX_LOANS = 5000;
export const MAX_FINDINGS = 1000;
export const MAX_APPLY = 200;
export const MAX_RANGE_DAYS = 62;
const CHUNK = 400;
const GROUP_TYPE = createGraphType('groups', '_id name branchId loanOfficerId')('groups');
const LOAN_TYPE = (alias) => createGraphType('loans', '_id clientId fullName groupId groupName branchId loId status slotNo loanCycle mcbu mcbuInterest')(alias);
const CLIENT_TYPE = createGraphType('client', '_id fullName groupId branchId loId status')('clients');
const ROW_FIELDS = '_id loanId prevLoanId clientId groupId branchId loId dateAdded draft status mcbu mcbuCol mcbuInterest mcbuWithdrawal mcbuReturnAmt remarks';
const ROW_TYPE = (alias) => createGraphType('cashCollections', ROW_FIELDS)(alias);
const RATE_TYPE = createGraphType('transactionSettings', 'mcbuInterestRate')('txn_rate');
const FEE_LOAN_TYPE = createGraphType('loans', `_id clientId fullName groupId groupName slotNo loanCycle principalLoan status dateGranted ${FEE_FIELDS.join(' ')}`)('loans');
const FEE_ROW_TYPE = createGraphType('cashCollections', `_id loanId dateAdded timeAdded status draft ${FEE_FIELDS.join(' ')}`)('rows');
const FEE_SETTINGS_TYPE = createGraphType('transactionSettings', 'admissionFee lrfRate cbhbFee addHospitalization otherPassbookFee otherPictureFee')('fee_settings');
const NOT_REJECTED = { _or: [{ status: { _is_null: true } }, { status: { _neq: 'reject' } }] };
const nextDay = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

/** The release-day row of each loan: its oldest row that is not rejected (one row per loan, found in the database). */
async function loadReleaseRows(loanIds) {
    const out = {};
    for (const part of chunks(loanIds)) {
        const rows = await graph.query(queryQl(FEE_ROW_TYPE, { where: { _and: [{ loanId: { _in: part } }, NOT_REJECTED] }, distinct_on: ['loanId'], order_by: [{ loanId: 'asc' }, { dateAdded: 'asc' }, { timeAdded: 'asc' }] })).then((r) => r.data?.rows ?? []);
        rows.forEach((r) => { out[r.loanId] = r; });
    }
    return out;
}

const chunks = (a, n = CHUNK) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
const byId = (list) => Object.fromEntries(list.map((x) => [x._id, x]));
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);
export const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s ?? ''));

async function loadGroups(branchId, extraIds = []) {
    const inBranch = await graph.query(queryQl(GROUP_TYPE, { where: { branchId: { _eq: branchId } } })).then((r) => r.data?.groups ?? []);
    const have = new Set(inBranch.map((g) => g._id));
    const missing = [...new Set(extraIds.filter((id) => id && !have.has(id)))];
    const extra = [];
    for (const part of chunks(missing)) extra.push(...await graph.query(queryQl(GROUP_TYPE, { where: { _id: { _in: part } } })).then((r) => r.data?.groups ?? []));
    return byId([...inBranch, ...extra]);
}

const scopeOr = (branchId, groupIds) => ({ _or: [{ branchId: { _eq: branchId } }, ...(groupIds.length ? [{ groupId: { _in: groupIds } }] : [])] });

export async function scan({ check, branchId, loId = null, groupId = null, from, to }) {
    const def = BULK_CHECKS[check];
    if (!def) return { error: 'Unknown check.' };
    if (!branchId) return { error: 'Pick a branch.' };
    if (def.requiresLo && !loId && !groupId) return { error: 'Pick a loan officer (or a group). This check is run for one loan officer at a time.' };
    if (def.needsDates) {
        if (!isDay(from) || !isDay(to)) return { error: 'This check needs a date range.' };
        if (from > to) return { error: 'The start date is after the end date.' };
        if (daysBetween(from, to) > MAX_RANGE_DAYS) return { error: `Use a date range of at most ${MAX_RANGE_DAYS} days.` };
    }
    const branchGroups = await graph.query(queryQl(GROUP_TYPE, { where: { branchId: { _eq: branchId } } })).then((r) => r.data?.groups ?? []);
    // Narrowing: a whole branch, one loan officer's groups, or one group. When narrowed, loans are found by GROUP only
    // (a loan's group is the source of truth), and rows by the loans of those groups, so rows with a wrong group/branch id are still found.
    const narrowed = !!(loId || groupId);
    let scopeGroups = branchGroups;
    if (groupId) {
        scopeGroups = branchGroups.filter((g) => g._id === groupId);
        if (!scopeGroups.length) return { error: 'That group is not in this branch.' };
    } else if (loId) scopeGroups = branchGroups.filter((g) => g.loanOfficerId === loId);
    const groupIds = scopeGroups.map((g) => g._id);
    if (narrowed && !groupIds.length) return { check, label: def.label, fixable: def.fixable, scanned: 0, truncated: false, total: 0, findings: [], groups: {} };
    const scopeFilter = () => (narrowed ? { groupId: { _in: groupIds } } : scopeOr(branchId, groupIds));
    let findings = []; let scanned = 0; let truncated = false;

    if (def.other) { // fund transfers / client transfers / management lines: list only
        const OT = {
            'fund-transfer': { table: 'fund_transfer', fields: '_id transactionCode giverBranchId receiverBranchId amount status giverApprovalStatus receiverApprovalStatus insertedDate deleted', date: 'insertedDate', branchCols: ['giverBranchId', 'receiverBranchId'] },
            'client-transfer': { table: 'transferClients', fields: '_id selectedClientId sourceBranchId targetBranchId sourceGroupId targetGroupId dateAdded', date: 'dateAdded', branchCols: ['sourceBranchId', 'targetBranchId'], groupCols: ['sourceGroupId', 'targetGroupId'] },
            'management-balance': { table: 'management_transactions', fields: '_id branch_id account_id transaction_type debit credit total_balance date_added', date: 'date_added', branchCols: ['branch_id'] },
        }[check];
        const where = [{ _or: OT.branchCols.map((c) => ({ [c]: { _eq: branchId } })) }, { [OT.date]: { _gte: from, _lt: new Date(Date.parse(`${to}T00:00:00Z`) + 86400000).toISOString().slice(0, 10) } }];
        if (narrowed && OT.groupCols) where.push({ _or: OT.groupCols.map((c) => ({ [c]: { _in: groupIds.length ? groupIds : ['-'] } })) });
        let rows = await graph.query(queryQl(createGraphType(OT.table, OT.fields)('rows'), { where: { _and: where }, order_by: [{ [OT.date]: 'asc' }], limit: MAX_LOANS + 1 })).then((r) => r.data?.rows ?? []);
        truncated = rows.length > MAX_LOANS; if (truncated) rows.length = MAX_LOANS;
        scanned = rows.length;
        const bIds = [...new Set(rows.flatMap((r) => ['giverBranchId', 'receiverBranchId', 'sourceBranchId', 'targetBranchId', 'branch_id'].map((c) => r[c]).filter(Boolean)))];
        const bs = bIds.length ? await graph.query(queryQl(createGraphType('branches', '_id name code')('b'), { where: { _id: { _in: bIds } } })).then((r) => r.data?.b ?? []) : [];
        const branchName = Object.fromEntries(bs.map((b) => [b._id, `${b.code} ${b.name}`]));
        if (check === 'fund-transfer') findings = evalFundTransfers({ rows, branchName });
        else if (check === 'management-balance') {
            // one line before the range, so the first line in it can be judged too
            const prev = await graph.query(queryQl(createGraphType(OT.table, OT.fields)('p'), { where: { _and: [{ branch_id: { _eq: branchId } }, { date_added: { _lt: from } }] }, order_by: [{ date_added: 'desc' }], limit: 1 })).then((r) => r.data?.p ?? []);
            findings = evalManagementBalance({ rows: [...prev, ...rows], branchName }).filter((f) => !prev.some((p) => p._id === f.id));
        } else {
            const gIds = [...new Set(rows.flatMap((r) => [r.sourceGroupId, r.targetGroupId]).filter(Boolean))];
            const gs = []; for (const part of chunks(gIds)) gs.push(...await graph.query(queryQl(GROUP_TYPE, { where: { _id: { _in: part } } })).then((r) => r.data?.groups ?? []));
            const cIds = [...new Set(rows.map((r) => r.selectedClientId).filter(Boolean))];
            const cs = []; for (const part of chunks(cIds)) cs.push(...await graph.query(queryQl(CLIENT_TYPE, { where: { _id: { _in: part } } })).then((r) => r.data?.clients ?? []));
            findings = evalClientTransfers({ rows, groupsById: byId(gs), branchName, clientName: Object.fromEntries(cs.map((c) => [c._id, c.fullName])) });
        }
        const total = findings.length;
        return { check, label: def.label, fixable: false, unit: def.unit, scanned, truncated, total, findings: findings.slice(0, MAX_FINDINGS), groups: Object.fromEntries(scopeGroups.map((g) => [g._id, g.name])) };
    }

    if (check === 'loan-fees') {
        const loans = await graph.query(queryQl(FEE_LOAN_TYPE, { where: { _and: [{ groupId: { _in: groupIds } }, { status: { _in: ['active', 'completed'] } }, { dateGranted: { _gte: from, _lt: nextDay(to) } }] }, order_by: [{ groupName: 'asc' }, { slotNo: 'asc' }], limit: MAX_LOANS + 1 })).then((r) => r.data?.loans ?? []);
        truncated = loans.length > MAX_LOANS; if (truncated) loans.length = MAX_LOANS;
        scanned = loans.length;
        const [settings, releaseRows] = await Promise.all([
            graph.query(queryQl(FEE_SETTINGS_TYPE, { limit: 1 })).then((r) => r.data?.fee_settings?.[0] ?? null),
            loadReleaseRows(loans.map((l) => l._id)),
        ]);
        if (!settings) return { error: 'The fee settings could not be read.' };
        findings = evalLoanFees({ loans, releaseRows, settings });
    } else if (['loan-name', 'loan-ids', 'client-ids'].includes(check)) {
        const statuses = check === 'client-ids' ? ['active', 'pending'] : ['active', 'completed', 'pending'];
        const loans = await graph.query(queryQl(LOAN_TYPE('loans'), { where: { _and: [scopeFilter(), { status: { _in: statuses } }] }, limit: MAX_LOANS + 1 })).then((r) => r.data?.loans ?? []);
        truncated = loans.length > MAX_LOANS; if (truncated) loans.length = MAX_LOANS;
        scanned = loans.length;
        if (check === 'loan-name') {
            const clients = [];
            for (const part of chunks([...new Set(loans.map((l) => l.clientId).filter(Boolean))])) clients.push(...await graph.query(queryQl(CLIENT_TYPE, { where: { _id: { _in: part } } })).then((r) => r.data?.clients ?? []));
            findings = evalLoanNames({ loans, clientsById: byId(clients) });
        } else {
            const groupsById = await loadGroups(branchId, loans.map((l) => l.groupId));
            if (check === 'loan-ids') findings = evalLoanIds({ loans, groupsById });
            else {
                const clients = [];
                for (const part of chunks([...new Set(loans.map((l) => l.clientId).filter(Boolean))])) clients.push(...await graph.query(queryQl(CLIENT_TYPE, { where: { _id: { _in: part } } })).then((r) => r.data?.clients ?? []));
                const openLoanByClient = {}; loans.forEach((l) => { if (!openLoanByClient[l.clientId] || l.status === 'active') openLoanByClient[l.clientId] = l; });
                findings = evalClientIds({ clients, openLoanByClient, groupsById });
            }
        }
    } else {
        // row based checks: rows in the range found by branchId OR the branch's groups
        const extra = [{ dateAdded: { _gte: from, _lte: to } }, ...(check === 'mcbu-interest' ? [{ mcbuInterest: { _gt: 0 } }] : [])];
        let rows = [];
        if (narrowed) {
            const scopeLoans = await graph.query(queryQl(LOAN_TYPE('sl'), { where: { groupId: { _in: groupIds } }, limit: MAX_LOANS * 2 })).then((r) => r.data?.sl ?? []);
            for (const part of chunks(scopeLoans.map((l) => l._id))) {
                rows.push(...await graph.query(queryQl(ROW_TYPE('rows'), { where: { _and: [{ loanId: { _in: part } }, ...extra] }, order_by: [{ dateAdded: 'desc' }], limit: MAX_LOANS + 1 })).then((r) => r.data?.rows ?? []));
                if (rows.length > MAX_LOANS) break;
            }
        } else {
            rows = await graph.query(queryQl(ROW_TYPE('rows'), { where: { _and: [scopeOr(branchId, groupIds), ...extra] }, order_by: [{ dateAdded: 'desc' }], limit: MAX_LOANS + 1 })).then((r) => r.data?.rows ?? []);
        }
        truncated = rows.length > MAX_LOANS; if (truncated) rows.length = MAX_LOANS;
        scanned = rows.length;
        const loanIds = [...new Set(rows.flatMap((r) => [r.loanId, check === 'mcbu-interest' ? r.prevLoanId : null]).filter(Boolean))];
        const loans = [];
        for (const part of chunks(loanIds)) loans.push(...await graph.query(queryQl(LOAN_TYPE('loans'), { where: { _id: { _in: part } } })).then((r) => r.data?.loans ?? []));
        const loansById = byId(loans);
        if (check === 'row-ids') {
            const groupsById = await loadGroups(branchId, loans.map((l) => l.groupId));
            findings = evalRowIds({ rows, loansById, groupsById });
        } else {
            const year = from.slice(0, 4); const toYear = to.slice(0, 4);
            const clientIds = [...new Set(rows.map((r) => r.clientId).filter(Boolean))];
            const clientRowsByClient = {};
            for (const part of chunks(clientIds, 150)) {
                const all = await graph.query(queryQl(ROW_TYPE('crows'), { where: { clientId: { _in: part }, dateAdded: { _gte: `${year}-01-01`, _lte: `${toYear}-12-31` } }, order_by: [{ dateAdded: 'asc' }] })).then((r) => r.data?.crows ?? []);
                all.forEach((r) => { (clientRowsByClient[r.clientId] ??= []).push(r); });
            }
            const rate = await graph.query(queryQl(RATE_TYPE, { limit: 1 })).then((r) => Number(r.data?.txn_rate?.[0]?.mcbuInterestRate)).catch(() => NaN);
            findings = evalMcbuInterest({ rows, clientRowsByClient, loansById, prevLoansById: loansById, rate: rate > 0 ? rate : DEFAULT_RATE });
        }
    }
    const total = findings.length;
    if (findings.length > MAX_FINDINGS) findings = findings.slice(0, MAX_FINDINGS);
    return { check, label: def.label, fixable: def.fixable, scanned, truncated, total, findings, groups: Object.fromEntries(scopeGroups.map((g) => [g._id, g.name])) };
}

// re-derive ONE row's mcbu-interest findings from the data (never trust the browser's numbers)
async function rederiveMcbu(rowId) {
    const row = (await graph.query(queryQl(ROW_TYPE('r1'), { where: { _id: { _eq: rowId } }, limit: 1 })).then((r) => r.data?.r1 ?? []))[0];
    if (!row || !row.loanId) return [];
    const year = String(row.dateAdded).slice(0, 4);
    const crows = await graph.query(queryQl(ROW_TYPE('crows'), { where: { clientId: { _eq: row.clientId }, dateAdded: { _gte: `${year}-01-01`, _lte: `${year}-12-31` } }, order_by: [{ dateAdded: 'asc' }] })).then((r) => r.data?.crows ?? []);
    const ids = [row.loanId, row.prevLoanId].filter(Boolean);
    const loans = await graph.query(queryQl(LOAN_TYPE('loans'), { where: { _id: { _in: ids } } })).then((r) => r.data?.loans ?? []);
    const rate = await graph.query(queryQl(RATE_TYPE, { limit: 1 })).then((r) => Number(r.data?.txn_rate?.[0]?.mcbuInterestRate)).catch(() => NaN);
    return evalMcbuInterest({ rows: [row], clientRowsByClient: { [row.clientId]: crows }, loansById: byId(loans), prevLoansById: byId(loans), rate: rate > 0 ? rate : DEFAULT_RATE });
}

// ── apply ───────────────────────────────────────────────────────────────────────────────────────────
// For each selected finding the server re-derives what the value SHOULD be from the data (the client's `expected` must match it),
// takes the group lock for the duration, runs the normal validation, and saves through applyEdit (trail + audit_logs).
// Items with warnings are skipped (fix those one by one in the editor, where warnings can be reviewed).
export async function applyBulk({ req, user, check, items, reason, ticketRef }) {
    if (!BULK_CHECKS[check]?.fixable) return { error: 'This check can only be reviewed, not applied in bulk.' };
    if (!Array.isArray(items) || !items.length) return { error: 'Select at least one finding.' };
    if (items.length > MAX_APPLY) return { error: `Apply at most ${MAX_APPLY} findings at a time.` };
    if (typeof reason !== 'string' || reason.trim().length < MIN_REASON_LENGTH) return { error: `A reason of at least ${MIN_REASON_LENGTH} characters is required.` };

    const cache = { group: new Map(), client: new Map(), loan: new Map(), openLoan: new Map() };
    const group = async (id) => { if (!id) return null; if (!cache.group.has(id)) cache.group.set(id, (await findGroups({ _id: { _eq: id } }))?.[0] ?? null); return cache.group.get(id); };
    const loan = async (id) => { if (!id) return null; if (!cache.loan.has(id)) cache.loan.set(id, await loadRecord('loans', id)); return cache.loan.get(id); };
    const client = async (id) => { if (!id) return null; if (!cache.client.has(id)) cache.client.set(id, await loadRecord('client', id)); return cache.client.get(id); };
    const openLoan = async (clientId) => {
        if (!cache.openLoan.has(clientId)) {
            const rows = await graph.query(queryQl(LOAN_TYPE('ol'), { where: { clientId: { _eq: clientId }, status: { _in: ['active', 'pending'] } }, order_by: [{ status: 'asc' }], limit: 1 })).then((r) => r.data?.ol ?? []);
            cache.openLoan.set(clientId, rows[0] ?? null);
        }
        return cache.openLoan.get(clientId);
    };
    const idValue = (g, field) => (field === 'branchId' ? g.branchId : field === 'loId' ? g.loanOfficerId : field === 'groupId' ? g._id : undefined);

    // what this item should become, and which group it belongs to (for the lock)
    async function truth(item, before) {
        if (item.entity === 'loans' && item.field === 'fullName') { const c = await client(before.clientId); return { value: c?.fullName ?? null, groupId: before.groupId }; }
        if (item.entity === 'loans') { const g = await group(before.groupId); return { value: g ? idValue(g, item.field) : null, groupId: before.groupId }; }
        if (item.entity === 'client') { const l = await openLoan(before._id); const g = l ? await group(l.groupId) : null; return { value: g ? idValue(g, item.field) : null, groupId: l?.groupId ?? null }; }
        if (item.entity === 'cashCollections' && check === 'loan-fees') {
            // the fee must still be the loan's, and the row must still be that loan's release-day row (the oldest, not rejected)
            const l = await loan(before.loanId);
            const rel = l ? (await loadReleaseRows([l._id]))[l._id] : null;
            if (!l || !rel || rel._id !== before._id) return { value: null, groupId: null };
            return { value: Number(l[item.field] ?? 0), groupId: l.groupId };
        }
        if (item.entity === 'cashCollections') { const l = await loan(before.loanId); const g = l ? await group(l.groupId) : null; return { value: g ? idValue(g, item.field) : null, groupId: l?.groupId ?? null }; }
        return { value: null, groupId: null };
    }

    const results = []; const acquired = new Set(); const mine = new Set();
    const skip = (item, message) => results.push({ key: item.key, status: 'skipped', message });
    try {
        for (const item of items) {
            if (!item || typeof item.id !== 'string' || !isAllowedFix(check, item.entity, item.field)) { skip(item ?? {}, 'This field cannot be fixed by this check.'); continue; }
            // mcbu-interest: the data decides. The finding must still exist, be fixable, and carry the same expected value;
            // the companion edits (loan MCBU) come from the server's own finding, not from the browser.
            let edits = [item]; let derivedGroupId = null;
            if (check === 'mcbu-interest') {
                if (typeof item.rowId !== 'string') { skip(item, 'Missing row.'); continue; }
                const d = (await rederiveMcbu(item.rowId)).find((f) => f.key === item.key && f.fixable && f.entity === item.entity && f.field === item.field);
                if (!d || String(d.expected) !== String(item.expected)) { skip(item, 'This finding no longer matches the data. Scan again.'); continue; }
                edits = [{ ...item, current: d.current }, ...(d.also ?? []).map((a) => ({ ...a, key: item.key, rule: item.rule }))];
                derivedGroupId = d.groupId;
            }
            const plan = []; let bad = null;
            for (const e of edits) {
                const prepared = await prepareEdit({ entity: e.entity, id: e.id, proposed: { [e.field]: e.expected }, expected: { [e.field]: e.current } });
                if (prepared.error) { bad = prepared.error; break; }
                const t = check === 'mcbu-interest' ? { value: e.expected, groupId: derivedGroupId } : await truth(e, prepared.before);
                if (t.value === null || t.value === undefined || String(t.value) !== String(e.expected)) { bad = 'The value to apply no longer matches the data. Scan again.'; break; }
                if (prepared.validation.errors.length) { bad = prepared.validation.errors.map((x) => x.message).join(' '); break; }
                if (prepared.validation.warnings.length) { bad = `Has warnings — fix it in the editor: ${prepared.validation.warnings.map((w) => w.message).join(' ')}`; break; }
                plan.push({ e, prepared, t });
            }
            if (bad) { skip(item, bad); continue; }
            if (!plan.some((x) => x.prepared.changes.length)) { skip(item, 'Already correct.'); continue; }
            const t = plan[0].t;

            if (t.groupId && !acquired.has(t.groupId) && !mine.has(t.groupId)) {
                const before = await getGroupLock(t.groupId);
                const r = await acquireGroupLock({ groupId: t.groupId, user, userName: `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim(), reason: `Bulk check: ${check}` });
                if (!r.ok) { skip(item, `Group is locked by ${r.lock?.user_name || 'another support user'}.`); continue; }
                (before && before.locked_by === user._id ? mine : acquired).add(t.groupId);
            }
            let editId = null;
            for (const { e, prepared } of plan) {
                if (!prepared.changes.length) continue;
                const r = await applyEdit({
                    req, user, entity: e.entity, id: e.id, prepared, reason: `${reason.trim()} [bulk check: ${check}]`, ticketRef: ticketRef || null, acknowledgedWarnings: false,
                    fix: { source: 'bulk-analyze', fields: { [e.field]: { rule: item.rule || `${e.entity}.${e.field}`, suggested: e.expected } } },
                });
                editId ??= r.editId;
            }
            results.push({ key: item.key, status: 'fixed', editId });
        }
    } finally {
        for (const groupId of acquired) { try { await releaseGroupLock({ groupId, userId: user._id }); } catch (e) { /* the lock expires on its own */ } }
    }
    return { results, fixed: results.filter((r) => r.status === 'fixed').length, skipped: results.filter((r) => r.status === 'skipped').length };
}
