// src/pages/api/v2/support/other-records.js
// GET ?entity=fund_transfer|transferClients|management_transactions &branchCode=B023 &from= &to= &q=
// Lists transactions that are not tied to one loan (newest first, max 50). Open one with GET record?entity=&id= and save it with POST update.
import { apiHandler } from '@/services/api-handler';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { BRANCH_TYPE } from '@/lib/support-branch-lookup';
import { requireSupportUser, fail } from '@/lib/support-edit-service';
import { getSupportBranchScope } from '@/lib/support-edit-config';
import { findBranches } from '@/lib/support-branch-lookup';
import { R } from '@/lib/api/role-rules';

const graph = new GraphProvider();
const esc = (s) => String(s ?? '').replace(/[%_]/g, '');
const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

// per type: what to select, which date column orders / filters it, which columns carry the branch, what free text searches
const KINDS = {
    fund_transfer: { table: 'fund_transfer', fields: '_id transactionCode giverBranchId receiverBranchId amount account status transferType insertedDate deleted', date: 'insertedDate', branchCols: ['giverBranchId', 'receiverBranchId'], text: ['transactionCode', 'account', 'description'] },
    transferClients: { table: 'transferClients', fields: '_id selectedClientId sourceBranchId targetBranchId sourceGroupId targetGroupId status dateAdded selectedSlotNo currentSlotNo', date: 'dateAdded', branchCols: ['sourceBranchId', 'targetBranchId'], groupCols: ['sourceGroupId', 'targetGroupId'], text: ['selectedClientId'] },
    dcs_beginning_balances: { table: 'dcs_beginning_balances', idCol: 'id', fields: 'id branch_id balance_date beginning_balance updated_at', date: 'balance_date', branchCols: ['branch_id'], text: [] },
    otherIncomeMiscTransactions: { table: 'otherIncomeMiscTransactions', fields: '_id branchId transactionDate description othersAmount interestFromBank ackpNonAgentCsf badDebtCollection motorcycleAdvance salaryAdvance newClientPassbook replacementPassbook staffExcessRemittance penalties', date: 'transactionDate', branchCols: ['branchId'], text: ['description'] },
    // voucher lines: found through their voucher (branch + date live on dcs_transactions)
    dcs_transaction_items: { table: 'dcs_transactions', idCol: 'id', fields: 'id branch_id voucher_no paid_to transaction_date total_amount', date: 'transaction_date', branchCols: ['branch_id'], text: ['voucher_no', 'paid_to'], items: true },
    management_transactions: { table: 'management_transactions', fields: '_id branch_id account_id transaction_type debit credit total_balance date_added remarks', date: 'date_added', branchCols: ['branch_id'], text: ['remarks', 'transaction_type'] },
};

export default apiHandler({ get: list }, { roles: R.ADMIN });

async function list(req, res) {
    const user = await requireSupportUser(req, res);
    if (!user) return;
    const k = KINDS[req.query.entity];
    if (!k) return fail(res, 'Unknown transaction type.');

    const scope = getSupportBranchScope(user);
    const and = [];
    let branch = null;
    // Options for the pickers: loan officers and groups of one branch.
    if (req.query.options && req.query.branchId) {
        const bid = String(req.query.branchId);
        if (scope && !scope.includes(bid)) return fail(res, 'Branch not available.');
        const d = await graph.query(
            queryQl(createGraphType('users', '_id firstName lastName loNo')('los'), { where: { designatedBranchId: { _eq: bid }, loNo: { _is_null: false } }, order_by: [{ loNo: 'asc' }], limit: 100 }),
            queryQl(createGraphType('groups', '_id name loanOfficerId groupNo')('groups'), { where: { branchId: { _eq: bid } }, order_by: [{ name: 'asc' }], limit: 500 }),
        ).then((r) => r.data ?? {});
        return res.status(200).json({ success: true, los: d.los ?? [], groups: d.groups ?? [] });
    }
    // Branch: typed code or name (`branch`, or the older `branchCode`), or an id the page already picked (`branchId`).
    const typed = String(req.query.branch ?? req.query.branchCode ?? '').trim();
    if (req.query.branchId) {
        const b = await graph.query(queryQl(BRANCH_TYPE, { where: { _id: { _eq: String(req.query.branchId) } }, limit: 1 })).then((r) => r.data?.branches?.[0]);
        if (!b || (scope && !scope.includes(b._id))) return fail(res, 'Branch not available.');
        branch = b;
    } else if (typed) {
        const found = await findBranches(graph, typed, scope);
        if (!found.length) return fail(res, `No branch matches "${typed}". Try the code (B023) or part of the name.`);
        if (found.length > 1) return res.status(200).json({ success: true, choose: found });
        branch = found[0];
    }
    if (branch) and.push({ _or: k.branchCols.map((c) => ({ [c]: { _eq: branch._id } })) });
    else if (scope) and.push({ _or: k.branchCols.map((c) => ({ [c]: { _in: scope } })) });
    // Loan officer / group: only client transfers carry a group, so they narrow that list (an LO = the groups they handle).
    if ((req.query.loId || req.query.groupId) && k.groupCols) {
        let groupIds = req.query.groupId ? [String(req.query.groupId)] : null;
        if (!groupIds) {
            const gs = await graph.query(queryQl(createGraphType('groups', '_id')('groups'), { where: { loanOfficerId: { _eq: String(req.query.loId) } }, limit: 500 })).then((r) => r.data?.groups ?? []);
            groupIds = gs.map((g) => g._id);
        }
        and.push({ _or: k.groupCols.map((c) => ({ [c]: { _in: groupIds.length ? groupIds : ['-'] } })) });
    }
    const range = {};
    if (isDay(req.query.from)) range._gte = req.query.from;
    if (isDay(req.query.to)) range._lt = new Date(Date.parse(`${req.query.to}T00:00:00Z`) + 86400000).toISOString().slice(0, 10); // next day: also covers timestamps later on the last day
    if (Object.keys(range).length) and.push({ [k.date]: range });
    const q = String(req.query.q ?? '').trim();
    if (q && (k.text.length || !k.idCol)) and.push({ _or: [...(k.idCol ? [] : [{ _id: { _eq: q } }]), ...k.text.map((c) => ({ [c]: { _ilike: `%${esc(q)}%` } }))] });
    if (!and.length) return fail(res, 'Choose a branch or a date range first.');

    let rows = await graph.query(queryQl(createGraphType(k.table, k.fields)('rows'), { where: { _and: and }, order_by: [{ [k.date]: 'desc' }], limit: 50 })).then((r) => r.data?.rows ?? []);
    if (k.items) { // vouchers -> their lines (one row per line, carrying the voucher's branch / date / number)
        const heads = Object.fromEntries(rows.map((h) => [String(h.id), h]));
        const lines = rows.length ? await graph.query(queryQl(createGraphType('dcs_transaction_items', 'id transaction_id category code account_title description amount')('lines'), { where: { transaction_id: { _in: rows.map((h) => Number(h.id)) } }, order_by: [{ transaction_id: 'desc' }, { id: 'asc' }], limit: 200 })).then((r) => r.data?.lines ?? []) : [];
        rows = lines.map((l) => { const h = heads[String(l.transaction_id)] ?? {}; return { ...l, branch_id: h.branch_id, _branchId: h.branch_id, voucher_no: h.voucher_no, paid_to: h.paid_to, transaction_date: h.transaction_date }; });
    }
    if (k.idCol) rows = rows.map((r) => ({ ...r, _id: String(r[k.idCol]) }));

    // readable branch / client names for the list
    const bIds = [...new Set(rows.flatMap((r) => ['giverBranchId', 'receiverBranchId', 'sourceBranchId', 'targetBranchId', 'branch_id'].map((c) => r[c]).filter(Boolean)))];
    const cIds = [...new Set(rows.map((r) => r.selectedClientId).filter(Boolean))];
    const [bs, cs] = await Promise.all([
        bIds.length ? graph.query(queryQl(BRANCH_TYPE, { where: { _id: { _in: bIds } }, limit: 200 })).then((r) => r.data?.branches ?? []) : [],
        cIds.length ? graph.query(queryQl(createGraphType('client', '_id fullName')('c'), { where: { _id: { _in: cIds } }, limit: 200 })).then((r) => r.data?.c ?? []) : [],
    ]);
    const bName = Object.fromEntries(bs.map((b) => [b._id, `${b.code} ${b.name}`]));
    const cName = Object.fromEntries(cs.map((c) => [c._id, c.fullName]));
    return res.status(200).json({ success: true, entity: req.query.entity, branch, rows: rows.map((r) => ({ ...r, _branchNames: Object.fromEntries(['giverBranchId', 'receiverBranchId', 'sourceBranchId', 'targetBranchId', 'branch_id'].filter((c) => r[c]).map((c) => [c, bName[r[c]] ?? r[c]])), _clientName: cName[r.selectedClientId] ?? null })) });
}
