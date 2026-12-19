// src/pages/api/v2/support/cases.js
//   GET  ?parse=<text>                 -> parsed fields from a pasted report (nothing saved)
//   GET  ?find=1&branchCode=&lo=&group=&slot=&client=   -> matching loans (max 15) with their group / LO
//   GET  ?list=open|active|done|not-handled|all -> recent cases ('active' = everything still being worked)
//   GET  ?stats=1&from=&to=&by=branch|lo&branchCode=   -> cases per branch / loan officer for a period (counts, days to close, repeat clients)
//   GET  ?id=<case id>                 -> the case + every support edit made for it (support_edits.ticket_ref = case id)
//   POST { fields }                    -> open a case, returns its reference
//   POST { id, status, note }          -> close / update a case
import { apiHandler } from '@/services/api-handler';
import moment from 'moment-timezone';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl, insertQl, updateQl } from '@/lib/graph/graph.util';
import { requireSupportUser, fail } from '@/lib/support-edit-service';
import { getSupportBranchScope } from '@/lib/support-edit-config';
import { evalDayClose, summariseDayClose } from '@/lib/support-day-check';
import { findBranches } from '@/lib/support-branch-lookup';
import { classifyCases, summariseCases } from '@/lib/support-case-stats';
import { parseBatch, normBranchCode, CONCERN_TYPES, HANDLED } from '@/lib/support-case-parser';
import { STATUS_KEYS, ACTIVE_STATUSES, CONCERN_TO_CATEGORY, defaultPriority, isActiveStatus } from '@/lib/support-ticket-config';
import { R } from '@/lib/api/role-rules';

const graph = new GraphProvider();
const CASE_FIELDS = '_id report_text reported_by branch_code branch_name lo_name group_name slot_no client_name case_date concern_type status note client_id loan_id created_by created_by_name created_at closed_at ticket_no title category subcategory priority source requester_id requester_name assignee_id assignee_name resolved_at updated_at';
const CASE_TYPE = createGraphType('support_cases', CASE_FIELDS);
const EDIT_TYPE = createGraphType('support_edits', '_id edited_at user_name entity_type entity_id reason changes fix_source ticket_ref');
const BRANCH_TYPE = createGraphType('branches', '_id name code')('branches');
const LO_TYPE = createGraphType('users', '_id firstName lastName loNo')('los');
const GROUP_TYPE = createGraphType('groups', '_id name loanOfficerId loanOfficerName')('groups');
const GROUP_ROW_TYPE = createGraphType('cashCollections', '_id loanId clientId groupId fullName groupName slotNo dateAdded csfIn csfCollection csf status draft')('rows');
const LOAN_TYPE = createGraphType('loans', '_id clientId fullName loanCycle status mcbu csf loanBalance groupId groupName slotNo branchId branchName loId')('loans');

const UNCLAIMED_TYPE = createGraphType('unclaimed_amount_transactions', '_id client_id loan_id group_id branch_id cash_collection_id status source_type entry_date date_added mcbu_amount csf_amount modified_date')('claimed_tx');
const OFFSET_CC_TYPE = (alias) => createGraphType('cashCollections', '_id loanId clientId dateAdded mcbuReturnAmt csfReturnAmt paymentCollection draft')(alias);
const STATUSES = STATUS_KEYS; // open | in-progress | waiting | escalated | resolved | closed | not-handled | cancelled | done (legacy)
const esc = (s) => String(s ?? '').replace(/[%_]/g, '');
const nameTokens = (n) => String(n ?? '').split(/[\s,]+/).map(esc).filter((t) => t.length > 1).slice(0, 5);
const str = (v, n = 200) => (v == null || v === '' ? null : String(v).slice(0, n));

export default apiHandler({ get: read, post: write }, { roles: R.ADMIN });

async function read(req, res) {
    const user = await requireSupportUser(req, res);
    if (!user) return;
    const q = req.query;

    if (q.parse !== undefined) return res.status(200).json({ success: true, report: parseBatch(String(q.parse).slice(0, 8000)) });

    if (q.find) {
        const scope = getSupportBranchScope(user);
        const code = normBranchCode(q.branchCode);
        if (!code) return fail(res, 'Enter the branch code (for example B023).');
        const branch = (await findBranches(graph, code, scope))[0];
        if (!branch) return fail(res, `Branch ${code} was not found.`);

        const base = { branchId: { _eq: branch._id } };
        let loName = null;
        if (q.lo) {
            const loNo = String(q.lo).replace(/\D/g, '');
            const los = await graph.query(queryQl(LO_TYPE, { where: { designatedBranchId: { _eq: branch._id }, loNo: { _eq: Number(loNo) } }, limit: 1 })).then((r) => r.data?.los ?? []);
            if (!los.length) return fail(res, `LO${loNo} was not found in ${branch.name}.`);
            base.loId = { _eq: los[0]._id }; loName = `${los[0].firstName ?? ''} ${los[0].lastName ?? ''}`.trim();
        }
        if (!q.slot && !q.client && !q.group && !q.lo) return fail(res, 'Add at least a slot, client name, group or LO.');
        // Reports are typed by hand (a name with a typo, a wrong slot, a group written differently). Try everything first, then
        // drop ONE of name / slot / group at a time and say which one was dropped, so the person still gets candidates to pick from.
        const build = (use) => {
            const w = { ...base, status: { _in: ['active', 'completed', 'closed'] } }; // closed = transferred / settled loans: a report can be about them too
            if (use.slot && q.slot) w.slotNo = { _eq: Number(q.slot) };
            if (use.client && q.client) w._and = nameTokens(q.client).map((t) => ({ fullName: { _ilike: `%${t}%` } })); // order and commas do not matter: "Corona, Joselyn" = "Joselyn Corona"
            if (use.group && q.group) w.groupName = { _ilike: `%${esc(q.group)}%` };
            return w;
        };
        const LABEL = { client: 'the name', slot: 'the slot number', group: 'the group name' };
        const tries = [{ use: { slot: true, client: true, group: true }, dropped: null }, ...['client', 'slot', 'group'].filter((k) => q[k]).map((k) => ({ use: { slot: true, client: true, group: true, [k]: false }, dropped: k }))];
        let loans = []; let relaxed = null;
        for (const t of tries) {
            loans = await graph.query(queryQl(LOAN_TYPE, { where: build(t.use), order_by: [{ dateGranted: 'desc' }], limit: 15 })).then((r) => r.data?.loans ?? []);
            if (loans.length) { relaxed = t.dropped; break; }
        }
        return res.status(200).json({ success: true, branch, loName, loans, relaxed, note: relaxed ? `No client matched exactly. These match everything except ${LABEL[relaxed]} (${q[relaxed]}). Check that it is the right person.` : null });
    }

    // "cannot lock / submit": why can the LO not close the day? (read-only)
    if (q.daycheck) {
        const scope = getSupportBranchScope(user);
        const code = normBranchCode(q.branchCode); const day = String(q.date ?? '');
        if (!code || !q.lo || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail(res, 'Branch code, loan officer and date are needed.');
        const branch = (await findBranches(graph, code, scope))[0];
        if (!branch) return fail(res, `Branch ${code} was not found.`);
        const los = await graph.query(queryQl(LO_TYPE, { where: { designatedBranchId: { _eq: branch._id }, loNo: { _eq: Number(String(q.lo).replace(/\D/g, '')) } }, limit: 1 })).then((r) => r.data?.los ?? []);
        if (!los.length) return fail(res, `${q.lo} was not found in ${branch.name}.`);
        const groups = await graph.query(queryQl(createGraphType('groups', '_id name occurence day status')('groups'), { where: { loanOfficerId: { _eq: los[0]._id } }, order_by: [{ name: 'asc' }], limit: 100 })).then((r) => r.data?.groups ?? []);
        const rows = await graph.query(queryQl(createGraphType('cashCollections', '_id groupId draft groupStatus status')('rows'), { where: { loId: { _eq: los[0]._id }, dateAdded: { _eq: day } }, limit: 5000 })).then((r) => r.data?.rows ?? []);
        const items = evalDayClose({ groups, rows, weekday: moment(day).format('dddd') });
        return res.status(200).json({ success: true, branch, lo: q.lo, date: day, items, summary: summariseDayClose(items) });
    }

    // "who caused the extra CSF In?": every row of the group on that day that carries CSF In, with the total
    if (q.groupcheck) {
        const scope = getSupportBranchScope(user);
        const code = normBranchCode(q.branchCode); const day = String(q.date ?? '');
        if (!code || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail(res, 'Branch code and date are needed to check the group.');
        const num = code.replace(/\D/g, '').replace(/^0+/, '');
        const branch = (await findBranches(graph, code, scope))[0];
        if (!branch) return fail(res, `Branch ${code} was not found.`);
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

    // what the selected row looked like BEFORE its transaction (a closed / offset row zeroes its own target and active loan)
    if (q.rowcontext) {
        const row = (await graph.query(queryQl(createGraphType('cashCollections', '_id loanId dateAdded status draft history targetCollection activeLoan loanBalance')('ctx_row'), { where: { _id: { _eq: String(q.rowcontext) } }, limit: 1 })).then((r) => r.data?.ctx_row ?? []))[0];
        if (!row) return fail(res, 'Row not found.');
        const [prev, loan] = await Promise.all([
            graph.query(queryQl(createGraphType('cashCollections', '_id dateAdded status targetCollection activeLoan loanBalance paymentCollection')('ctx_prev'), { where: { loanId: { _eq: row.loanId }, draft: { _neq: true }, dateAdded: { _lt: row.dateAdded } }, order_by: [{ dateAdded: 'desc' }], limit: 1 })).then((r) => r.data?.ctx_prev?.[0] ?? null),
            graph.query(queryQl(createGraphType('loans', '_id activeLoan amountRelease loanBalance loanTerms')('ctx_loan'), { where: { _id: { _eq: row.loanId } }, limit: 1 })).then((r) => r.data?.ctx_loan?.[0] ?? null),
        ]);
        return res.status(200).json({ success: true, history: row.history ?? null, prev, loan });
    }

    // the unclaimed / claimed records of one client, found by loan id OR client id (a record can carry either)
    if (q.claimed) {
        const clientId = String(q.clientId ?? ''); const loanId = String(q.loanId ?? '');
        if (!clientId && !loanId) return fail(res, 'Pick the client first.');
        const num = (v) => Number(v ?? 0) || 0;
        const recs = await graph.query(queryQl(UNCLAIMED_TYPE, { where: { _or: [...(loanId ? [{ loan_id: { _eq: loanId } }] : []), ...(clientId ? [{ client_id: { _eq: clientId } }] : [])] }, order_by: [{ date_added: 'desc' }], limit: 50 })).then((r) => r.data?.claimed_tx ?? []);
        const ccIds = [...new Set(recs.map((r) => r.cash_collection_id).filter(Boolean))];
        const ccs = ccIds.length ? await graph.query(queryQl(OFFSET_CC_TYPE('cc'), { where: { _id: { _in: ccIds } } })).then((r) => r.data?.cc ?? []) : [];
        const ccById = Object.fromEntries(ccs.map((c) => [c._id, c]));
        const records = recs.map((r) => {
            const cc = ccById[r.cash_collection_id];
            return {
                _id: r._id, source: r.source_type, status: r.status, groupId: r.group_id,
                matchedBy: loanId && r.loan_id === loanId ? 'loan' : 'client',
                entryDay: r.source_type === 'manual' ? String(r.entry_date ?? '').slice(0, 10) : String(cc?.dateAdded ?? r.entry_date ?? '').slice(0, 10),
                claimedAt: r.date_added, modifiedAt: r.modified_date,
                amount: r.source_type === 'manual' ? num(r.mcbu_amount) + num(r.csf_amount) : cc ? Math.round((num(cc.mcbuReturnAmt) + num(cc.csfReturnAmt) - num(cc.paymentCollection)) * 100) / 100 : null,
            };
        });
        // offset rows still waiting to be claimed (not in the table yet): listed so the support can see why a client is not in the Claimed list
        const open = await graph.query(queryQl(OFFSET_CC_TYPE('occ'), { where: { _and: [{ _or: [...(loanId ? [{ loanId: { _eq: loanId } }] : []), ...(clientId ? [{ clientId: { _eq: clientId } }] : [])] }, { remarks: { _contains: { value: 'offset-unclaimed' } } }, { _or: [{ draft: { _is_null: true } }, { draft: { _eq: false } }] }] }, order_by: [{ dateAdded: 'desc' }], limit: 10 })).then((r) => r.data?.occ ?? []);
        const known = new Set(recs.map((r) => r.cash_collection_id));
        const notClaimedYet = open.filter((c) => !known.has(c._id)).map((c) => ({ _id: c._id, entryDay: String(c.dateAdded ?? '').slice(0, 10), amount: Math.round((num(c.mcbuReturnAmt) + num(c.csfReturnAmt) - num(c.paymentCollection)) * 100) / 100 }));
        return res.status(200).json({ success: true, records, notClaimedYet });
    }

    if (q.stats) {
        const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s ?? ''));
        const to = isDay(q.to) ? String(q.to) : moment().tz('Asia/Manila').format('YYYY-MM-DD');
        const from = isDay(q.from) ? String(q.from) : moment.tz(to, 'Asia/Manila').subtract(30, 'days').format('YYYY-MM-DD');
        if (from > to) return fail(res, 'The start date is after the end date.');
        if (moment(to).diff(moment(from), 'days') > 366) return fail(res, 'Use a period of at most one year.');
        const by = q.by === 'lo' ? 'lo' : 'branch';
        const code = q.branchCode ? normBranchCode(q.branchCode) : null;
        const where = { _and: [{ created_at: { _gte: moment.tz(from, 'Asia/Manila').toISOString() } }, { created_at: { _lt: moment.tz(to, 'Asia/Manila').add(1, 'day').toISOString() } }, ...(code ? [{ branch_code: { _eq: code } }] : [])] };
        const cases = await graph.query(queryQl(CASE_TYPE('c'), { where, order_by: [{ created_at: 'desc' }], limit: 5001 })).then((r) => r.data?.c ?? []);
        const truncated = cases.length > 5000; if (truncated) cases.length = 5000;
        return res.status(200).json({ success: true, from, to, by, branchCode: code, truncated, ...summariseCases(cases, { by }) });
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
    // 'active' = every status that still needs work (the ticket inbox also uses these)
    const where = status === 'active' ? { status: { _in: ACTIVE_STATUSES } } : status === 'all' || !STATUSES.includes(status) ? {} : { status: { _eq: status } };
    const cases = await graph.query(queryQl(CASE_TYPE('c'), { where, order_by: [{ created_at: 'desc' }], limit: 50 })).then((r) => r.data?.c ?? []);
    return res.status(200).json({ success: true, cases });
}

// existing cases that match a new one (same concern, close in date, same loan / client, or the same group + client name when no loan is known)
async function findDuplicates({ b, concern }) {
    const ors = [];
    if (b.loanId) ors.push({ loan_id: { _eq: String(b.loanId) } });
    if (b.clientId) ors.push({ client_id: { _eq: String(b.clientId) } });
    if (!b.loanId && !b.clientId && (b.client || b.group)) ors.push({ _and: [{ branch_code: { _eq: normBranchCode(b.branchCode) } }, ...(b.group ? [{ group_name: { _ilike: `%${esc(b.group)}%` } }] : []), ...(b.client ? [{ client_name: { _ilike: `%${esc(b.client)}%` } }] : [])] });
    if (!ors.length) return { same: [], recent: [] };
    const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date ?? '') ? b.date : null;
    const where = { _and: [{ concern_type: { _eq: concern } }, { status: { _neq: 'cancelled' } }, { _or: ors }, ...(date ? [{ case_date: { _gte: moment(date).subtract(14, 'days').format('YYYY-MM-DD'), _lte: moment(date).add(14, 'days').format('YYYY-MM-DD') } }] : [])] };
    const existing = await graph.query(queryQl(CASE_TYPE('dc'), { where, order_by: [{ created_at: 'desc' }], limit: 30 })).then((r) => r.data?.dc ?? []).catch(() => []);
    const { same, recent } = classifyCases(existing, { loanId: b.loanId, clientId: b.clientId, date, concern, branchCode: b.branchCode, group: b.group, client: b.client });
    const ids = same.map((c) => c._id);
    const edits = ids.length ? await graph.query(queryQl(EDIT_TYPE('de'), { where: { ticket_ref: { _in: ids } }, limit: 500 })).then((r) => r.data?.de ?? []).catch(() => []) : [];
    const n = {}; edits.forEach((e) => { n[e.ticket_ref] = (n[e.ticket_ref] ?? 0) + 1; });
    const slim = (c) => ({ _id: c._id, status: c.status, case_date: c.case_date, created_at: c.created_at, created_by_name: c.created_by_name, note: c.note, client_name: c.client_name, editCount: n[c._id] ?? 0 });
    return { same: same.map(slim), recent: recent.slice(0, 5).map(slim) };
}

async function write(req, res) {
    const user = await requireSupportUser(req, res);
    if (!user) return;
    const b = req.body ?? {};
    const userName = `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim();

    if (b.id) {
        if (!STATUSES.includes(b.status)) return fail(res, 'Unknown status.');
        await graph.mutation(updateQl(CASE_TYPE('upd'), {
            set: { status: b.status, note: str(b.note, 500), closed_at: b.status === 'open' ? null : moment().toISOString(), resolved_at: isActiveStatus(b.status) ? null : moment().toISOString(), updated_at: moment().toISOString() },
            where: { _id: { _eq: String(b.id) } },
        }));
        return res.status(200).json({ success: true });
    }

    const concern = Object.keys(CONCERN_TYPES).includes(b.concern) ? b.concern : 'other';
    // the same problem reported twice: say so before a second case (and a second fix) is opened. force:true = "it is a different problem".
    const dup = await findDuplicates({ b, concern });
    if (dup.same.length && b.force !== true) return fail(res, 'This looks like a case that was already logged.', { duplicate: true, matches: dup.same });
    const seq = Math.floor(Math.random() * 9000) + 1000;
    const _id = `CASE-${moment().tz('Asia/Manila').format('YYYYMMDD')}-${seq}`;
    const row = {
        _id, report_text: str(b.reportText, 5000), reported_by: str(b.reportedBy, 100), branch_code: str(normBranchCode(b.branchCode), 20), branch_name: str(b.branchName, 100),
        lo_name: str(b.lo, 100), group_name: str(b.group, 100), slot_no: str(b.slot, 10), client_name: str(b.client, 150),
        case_date: /^\d{4}-\d{2}-\d{2}$/.test(b.date ?? '') ? b.date : null, concern_type: concern,
        status: HANDLED.includes(concern) ? 'open' : 'not-handled',
        client_id: str(b.clientId, 100), loan_id: str(b.loanId, 100),
        created_by: user._id, created_by_name: userName, created_at: moment().toISOString(), updated_at: moment().toISOString(),
        // ticket fields: the support person who logs the report is the requester and works it themselves
        title: str(`${CONCERN_TYPES[concern] ?? 'Reported case'}${b.client ? ` - ${b.client}` : ''}`, 120), description: str(b.reportText, 4000),
        category: (CONCERN_TO_CATEGORY[concern] ?? ['data-fix', 'other'])[0], subcategory: (CONCERN_TO_CATEGORY[concern] ?? ['data-fix', 'other'])[1],
        priority: defaultPriority((CONCERN_TO_CATEGORY[concern] ?? ['data-fix'])[0], (CONCERN_TO_CATEGORY[concern] ?? [])[1]), source: 'support-entered',
        requester_id: user._id, requester_name: userName, requester_role: 'support',
        ...(HANDLED.includes(concern) ? { assignee_id: user._id, assignee_name: userName, assigned_at: moment().toISOString(), first_response_at: moment().toISOString() } : {}),
    };
    await graph.mutation(insertQl(CASE_TYPE('ins'), { objects: [row] }));
    return res.status(200).json({ success: true, caseId: _id, recent: dup.recent });
}
