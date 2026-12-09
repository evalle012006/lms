// src/pages/api/v2/support/cases.js
//   GET  ?parse=<text>                 -> parsed fields from a pasted report (nothing saved)
//   GET  ?find=1&branchCode=&lo=&group=&slot=&client=   -> matching loans (max 15) with their group / LO
//   GET  ?list=open|done|not-handled|all -> recent cases
//   GET  ?id=<case id>                 -> the case + every support edit made for it (support_edits.ticket_ref = case id)
//   POST { fields }                    -> open a case, returns its reference
//   POST { id, status, note }          -> close / update a case
import { apiHandler } from '@/services/api-handler';
import moment from 'moment-timezone';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl, insertQl, updateQl } from '@/lib/graph/graph.util';
import { requireSupportUser, fail } from '@/lib/support-edit-service';
import { getSupportBranchScope } from '@/lib/support-edit-config';
import { parseBatch, normBranchCode, CONCERN_TYPES } from '@/lib/support-case-parser';

const graph = new GraphProvider();
const CASE_FIELDS = '_id report_text reported_by branch_code branch_name lo_name group_name slot_no client_name case_date concern_type status note client_id loan_id created_by created_by_name created_at closed_at';
const CASE_TYPE = createGraphType('support_cases', CASE_FIELDS);
const EDIT_TYPE = createGraphType('support_edits', '_id edited_at user_name entity_type entity_id reason changes fix_source');
const BRANCH_TYPE = createGraphType('branches', '_id name code')('branches');
const LO_TYPE = createGraphType('users', '_id firstName lastName loNo')('los');
const GROUP_TYPE = createGraphType('groups', '_id name loanOfficerId loanOfficerName')('groups');
const GROUP_ROW_TYPE = createGraphType('cashCollections', '_id loanId clientId groupId fullName groupName slotNo dateAdded csfIn csfCollection csf status draft')('rows');
const LOAN_TYPE = createGraphType('loans', '_id clientId fullName loanCycle status mcbu csf loanBalance groupId groupName slotNo branchId branchName loId')('loans');

const STATUSES = ['open', 'done', 'not-handled'];
const esc = (s) => String(s ?? '').replace(/[%_]/g, '');
const nameTokens = (n) => String(n ?? '').split(/[\s,]+/).map(esc).filter((t) => t.length > 1).slice(0, 5);
const str = (v, n = 200) => (v == null || v === '' ? null : String(v).slice(0, n));

export default apiHandler({ get: read, post: write });

async function read(req, res) {
    const user = await requireSupportUser(req, res);
    if (!user) return;
    const q = req.query;

    if (q.parse !== undefined) return res.status(200).json({ success: true, report: parseBatch(String(q.parse).slice(0, 8000)) });

    if (q.find) {
        const scope = getSupportBranchScope(user);
        const code = normBranchCode(q.branchCode);
        if (!code) return fail(res, 'Enter the branch code (for example B023).');
        const num = code.replace(/\D/g, '').replace(/^0+/, '');
        const branches = await graph.query(queryQl(BRANCH_TYPE, { where: { code: { _ilike: `%${esc(num)}` } }, limit: 10 })).then((r) => r.data?.branches ?? []);
        const branch = branches.find((b) => String(b.code).replace(/\D/g, '').replace(/^0+/, '') === num);
        if (!branch || (scope && !scope.includes(branch._id))) return fail(res, `Branch ${code} was not found.`);

        const where = { branchId: { _eq: branch._id } };
        if (q.slot) where.slotNo = { _eq: Number(q.slot) };
        if (q.client) where._and = nameTokens(q.client).map((t) => ({ fullName: { _ilike: `%${t}%` } })); // order and commas do not matter: "Corona, Joselyn" = "Joselyn Corona"
        if (q.group) where.groupName = { _ilike: `%${esc(q.group)}%` };
        let loName = null;
        if (q.lo) {
            const loNo = String(q.lo).replace(/\D/g, '');
            const los = await graph.query(queryQl(LO_TYPE, { where: { designatedBranchId: { _eq: branch._id }, loNo: { _eq: Number(loNo) } }, limit: 1 })).then((r) => r.data?.los ?? []);
            if (!los.length) return fail(res, `LO${loNo} was not found in ${branch.name}.`);
            where.loId = { _eq: los[0]._id }; loName = `${los[0].firstName ?? ''} ${los[0].lastName ?? ''}`.trim();
        }
        if (!q.slot && !q.client && !q.group && !q.lo) return fail(res, 'Add at least a slot, client name, group or LO.');
        const loans = await graph.query(queryQl(LOAN_TYPE, { where: { ...where, status: { _in: ['active', 'completed'] } }, order_by: [{ dateGranted: 'desc' }], limit: 15 })).then((r) => r.data?.loans ?? []);
        return res.status(200).json({ success: true, branch, loName, loans });
    }

    // "who caused the extra CSF In?": every row of the group on that day that carries CSF In, with the total
    if (q.groupcheck) {
        const scope = getSupportBranchScope(user);
        const code = normBranchCode(q.branchCode); const day = String(q.date ?? '');
        if (!code || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail(res, 'Branch code and date are needed to check the group.');
        const num = code.replace(/\D/g, '').replace(/^0+/, '');
        const branches = await graph.query(queryQl(BRANCH_TYPE, { where: { code: { _ilike: `%${esc(num)}` } }, limit: 10 })).then((r) => r.data?.branches ?? []);
        const branch = branches.find((b) => String(b.code).replace(/\D/g, '').replace(/^0+/, '') === num);
        if (!branch || (scope && !scope.includes(branch._id))) return fail(res, `Branch ${code} was not found.`);
        const gWhere = { branchId: { _eq: branch._id } };
        if (q.group) gWhere.name = { _ilike: `%${esc(q.group)}%` };
        if (q.lo) {
            const los = await graph.query(queryQl(LO_TYPE, { where: { designatedBranchId: { _eq: branch._id }, loNo: { _eq: Number(String(q.lo).replace(/\D/g, '')) } }, limit: 1 })).then((r) => r.data?.los ?? []);
            if (!los.length) return fail(res, `${q.lo} was not found in ${branch.name}.`);
            gWhere.loanOfficerId = { _eq: los[0]._id };
        }
        if (!q.group && !q.lo) return fail(res, 'Add the group (or the loan officer).');
        const groups = await graph.query(queryQl(GROUP_TYPE, { where: gWhere, limit: 5 })).then((r) => r.data?.groups ?? []);
        if (!groups.length) return fail(res, 'No group matched that branch / loan officer / group name.');
        if (groups.length > 1) return fail(res, `More than one group matched (${groups.map((g) => g.name).join(', ')}). Type the full group name.`);
        const rows = await graph.query(queryQl(GROUP_ROW_TYPE, { where: { groupId: { _eq: groups[0]._id }, dateAdded: { _gte: day, _lte: day } }, order_by: [{ slotNo: 'asc' }], limit: 100 })).then((r) => r.data?.rows ?? []);
        const withCsfIn = rows.filter((r) => Number(r.csfIn) > 0);
        return res.status(200).json({ success: true, group: groups[0], rows: withCsfIn, totalCsfIn: withCsfIn.reduce((a, r) => a + Number(r.csfIn), 0), rowsOnDay: rows.length });
    }

    if (q.id) {
        const [c, edits] = await Promise.all([
            graph.query(queryQl(CASE_TYPE('c'), { where: { _id: { _eq: String(q.id) } }, limit: 1 })).then((r) => r.data?.c ?? []),
            graph.query(queryQl(EDIT_TYPE('e'), { where: { ticket_ref: { _eq: String(q.id) } }, order_by: [{ edited_at: 'desc' }], limit: 100 })).then((r) => r.data?.e ?? []),
        ]);
        if (!c[0]) return fail(res, 'Case not found.');
        return res.status(200).json({ success: true, case: c[0], edits });
    }

    const status = String(q.list ?? 'open');
    const where = status === 'all' || !STATUSES.includes(status) ? {} : { status: { _eq: status } };
    const cases = await graph.query(queryQl(CASE_TYPE('c'), { where, order_by: [{ created_at: 'desc' }], limit: 50 })).then((r) => r.data?.c ?? []);
    return res.status(200).json({ success: true, cases });
}

async function write(req, res) {
    const user = await requireSupportUser(req, res);
    if (!user) return;
    const b = req.body ?? {};
    const userName = `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim();

    if (b.id) {
        if (!STATUSES.includes(b.status)) return fail(res, 'Unknown status.');
        await graph.mutation(updateQl(CASE_TYPE('upd'), {
            set: { status: b.status, note: str(b.note, 500), closed_at: b.status === 'open' ? null : moment().toISOString() },
            where: { _id: { _eq: String(b.id) } },
        }));
        return res.status(200).json({ success: true });
    }

    const concern = Object.keys(CONCERN_TYPES).includes(b.concern) ? b.concern : 'other';
    const seq = Math.floor(Math.random() * 9000) + 1000;
    const _id = `CASE-${moment().tz('Asia/Manila').format('YYYYMMDD')}-${seq}`;
    const row = {
        _id, report_text: str(b.reportText, 5000), reported_by: str(b.reportedBy, 100), branch_code: str(normBranchCode(b.branchCode), 20), branch_name: str(b.branchName, 100),
        lo_name: str(b.lo, 100), group_name: str(b.group, 100), slot_no: str(b.slot, 10), client_name: str(b.client, 150),
        case_date: /^\d{4}-\d{2}-\d{2}$/.test(b.date ?? '') ? b.date : null, concern_type: concern,
        status: ['csf-in', 'mcbu', 'csf-adjust', 'revert-offset', 'mcbu-interest'].includes(concern) ? 'open' : 'not-handled',
        client_id: str(b.clientId, 100), loan_id: str(b.loanId, 100),
        created_by: user._id, created_by_name: userName, created_at: moment().toISOString(),
    };
    await graph.mutation(insertQl(CASE_TYPE('ins'), { objects: [row] }));
    return res.status(200).json({ success: true, caseId: _id });
}
