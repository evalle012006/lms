// src/pages/api/v2/support/group-action.js
// GET  ?groupId=&date=                       -> the group, and how many of its rows on that day are closed (for the preview)
// POST { action: 'add-slots', groupId, toSlot, reason, caseId? }   raise capacity, open the new slot numbers
// POST { action: 'reopen', groupId, date, reason, caseId? }        closed day -> pending (same as the LO "open" button)
// Needs the group lock (like every other support write). Each action writes a support_edits row + audit log in one transaction.
import { apiHandler } from '@/services/api-handler';
import moment from 'moment-timezone';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl, updateQl, insertQl } from '@/lib/graph/graph.util';
import { generateUUID } from '@/lib/utils';
import { logAudit } from '@/lib/audit';
import { requireSupportUser, fail } from '@/lib/support-edit-service';
import { ensureEditLock } from '@/lib/support-lock';
import { getSupportBranchScope, getShortCode, MIN_REASON_LENGTH } from '@/lib/support-edit-config';
import { planAddSlots, isDay } from '@/lib/support-group-actions';
import { R } from '@/lib/api/role-rules';

const graph = new GraphProvider();
const GROUP_TYPE = createGraphType('groups', '_id name branchId branchName loanOfficerId loanOfficerName capacity noOfClients availableSlots status occurence')('g');
const EDIT_TYPE = createGraphType('support_edits', '_id')('edit_insert');

export default apiHandler({ get: preview, post: act }, { roles: R.ADMIN });

async function loadGroup(res, user, groupId) {
    if (!groupId) { fail(res, 'Pick a group.'); return null; }
    const g = await graph.query(queryQl(GROUP_TYPE, { where: { _id: { _eq: String(groupId) } }, limit: 1 })).then((r) => r.data?.g?.[0]);
    if (!g) { fail(res, 'Group not found.'); return null; }
    const scope = getSupportBranchScope(user);
    if (scope && !scope.includes(g.branchId)) { fail(res, 'Group not available.'); return null; }
    return g;
}
const closedWhere = (groupId, date) => ({ groupId: { _eq: groupId }, dateAdded: { _eq: date }, groupStatus: { _eq: 'closed' } });
const CC = createGraphType('cashCollections', '_id')('rows');

async function preview(req, res) {
    const user = await requireSupportUser(req, res); if (!user) return;
    const g = await loadGroup(res, user, req.query.groupId); if (!g) return;
    let closedRows = null;
    if (isDay(req.query.date)) closedRows = (await graph.query(queryQl(CC, { where: closedWhere(g._id, req.query.date), limit: 500 })).then((r) => r.data?.rows ?? [])).length;
    return res.status(200).json({ success: true, group: g, closedRows });
}

async function act(req, res) {
    const user = await requireSupportUser(req, res); if (!user) return;
    const { action, groupId, toSlot, date, caseId } = req.body ?? {};
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < MIN_REASON_LENGTH) return fail(res, `A reason of at least ${MIN_REASON_LENGTH} characters is required.`);
    const g = await loadGroup(res, user, groupId); if (!g) return;
    const lock = await ensureEditLock({ groupIds: [g._id], user, res, reason: `Group action: ${action}`, autoLock: req.body?.autoLock === true });
    if (lock.message) return fail(res, lock.message, lock.needsLock ? { needsLock: true } : {});

    const actorName = `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim();
    const now = moment().toISOString();
    const base = { _id: generateUUID(), edited_at: now, user_id: user._id, user_name: actorName, branch_id: g.branchId, reason, ticket_ref: caseId || null, warnings: null,
        ip_address: req.headers?.['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || null };
    let result; let changes; let audit; let message;

    if (action === 'add-slots') {
        const plan = planAddSlots({ capacity: g.capacity, availableSlots: g.availableSlots, toSlot });
        if (plan.error) return fail(res, plan.error);
        const set = { capacity: plan.capacity, availableSlots: plan.availableSlots, status: plan.status };
        changes = ['capacity', 'availableSlots', 'status'].map((f) => ({ field: f, before: g[f], after: set[f] }));
        const edit = { ...base, entity_type: 'groups', entity_id: g._id, changes, before_data: g, after_data: { ...g, ...set } };
        result = await graph.mutation(updateQl(GROUP_TYPE, { set, where: { _id: { _eq: g._id } } }), insertQl(EDIT_TYPE, { objects: [edit] })).then((r) => r.data);
        if (!(result?.g?.affected_rows ?? result?.g?.returning?.length)) return fail(res, 'The group was not updated.');
        audit = { action: 'SUPPORT_GROUP_SLOTS_ADDED', description: `${actorName} (${getShortCode(user)}) raised ${g.name} to ${plan.capacity} slots (added ${plan.added.join(', ')}). Reason: ${reason}`, beforeData: Object.fromEntries(changes.map((c) => [c.field, c.before])), afterData: set };
        base._id = edit._id;
        message = `${g.name} now has ${plan.capacity} slots. New slot(s): ${plan.added.join(', ')}.`;
    } else if (action === 'reopen') {
        if (!isDay(date)) return fail(res, 'Pick the date to reopen.');
        const rows = await graph.query(queryQl(CC, { where: closedWhere(g._id, date), limit: 500 })).then((r) => r.data?.rows ?? []);
        if (!rows.length) return fail(res, `No closed transaction was found for ${g.name} on ${date}. It may already be open.`);
        changes = [{ field: 'groupStatus', before: 'closed', after: 'pending', rows: rows.length, date }];
        const edit = { ...base, entity_type: 'cashCollections', entity_id: `${g._id}:${date}`, changes, before_data: { groupId: g._id, date, groupStatus: 'closed', rows: rows.length }, after_data: { groupId: g._id, date, groupStatus: 'pending', rows: rows.length } };
        result = await graph.mutation(updateQl(CC, { set: { groupStatus: 'pending' }, where: closedWhere(g._id, date) }), insertQl(EDIT_TYPE, { objects: [edit] })).then((r) => r.data);
        audit = { action: 'SUPPORT_TRANSACTION_REOPENED', description: `${actorName} (${getShortCode(user)}) reopened ${g.name} for ${date} (${rows.length} rows). Reason: ${reason}`, beforeData: { groupStatus: 'closed' }, afterData: { groupStatus: 'pending' } };
        base._id = edit._id;
        message = `${g.name} is open again for ${date} (${rows.length} rows). The branch can now continue the transaction.`;
    } else return fail(res, 'Unknown action.');

    await logAudit(req, { ...audit, category: 'SUPPORT', severity: 'WARNING', entityType: 'groups', entityId: g._id, branchId: g.branchId, userId: user._id, userName: actorName, metadata: { supportEditId: base._id, reason, ticketRef: caseId || null } });
    return res.status(200).json({ success: true, message, editId: base._id, changes });
}
