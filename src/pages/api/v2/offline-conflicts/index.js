// src/pages/api/v2/offline-conflicts/index.js
// Refused offline saves from the staff app (migration mobile 010). The BM resolves them.
//   POST { action: 'report', items: [...] }          phone reports refused outbox items (idempotent per request_id)
//   GET  ?branchId=&mine=1                           open conflicts: BM/supervisor for a branch, or the caller's own (mine=1)
//   GET  ?resolvedFor=me                             the caller's conflicts resolved by a BM (phone drops its copies)
//   POST { action: 'resolve', requestId, resolution: 'discarded'|'re-entered', note }   BM and above, audited
import { apiHandler } from '@/services/api-handler';
import { isAllowed } from '@/services/auth-access';
import { R } from '@/lib/api/role-rules';
import { getBranchScope, branchInScope } from '@/lib/api/access-scope';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, insertQl, queryQl, updateQl } from '@/lib/graph/graph.util';
import { findUserById } from '@/lib/graph.functions';
import { logAudit } from '@/lib/audit';
import moment from 'moment';

const graph = new GraphProvider();
const FIELDS = 'request_id lo_id branch_id kind label endpoint group_id entry_date entered_at message payload reported_at resolved_at resolved_by resolution resolution_note';
const TYPE = createGraphType('offline_conflicts', FIELDS);
const MAX_ITEMS = 100;
// Loan officer and everyone above (branch manager, supervisors, admin). Cashier and finance are out.
const canUse = (u) => isAllowed(u, R.LO_UP);
// Branch manager, supervisors, admin: see a branch's entries and resolve them.
const isSupervisor = (u) => isAllowed(u, R.BM_SUP);
const NOT_ALLOWED = 'Your role cannot use offline mode.';
const ok = (res, body = {}) => res.status(200).json({ success: true, ...body });
const fail = (res, message) => res.status(200).json({ success: false, error: true, message });

// Photos are not kept here (they can be large and are only needed to resend).
const stripPhotos = (p) => {
    if (!p || typeof p !== 'object') return p ?? null;
    const out = Array.isArray(p) ? p.map(stripPhotos) : { ...p };
    if (!Array.isArray(out)) {
        for (const k of Object.keys(out)) {
            if (/base64$/i.test(k)) out[k] = out[k] ? '[photo]' : null;
            else if (out[k] && typeof out[k] === 'object') out[k] = stripPhotos(out[k]);
        }
    }
    return out;
};

export default apiHandler({ get: list, post: act });

async function list(req, res) {
    const user = await findUserById(req.auth.sub);
    if (!user) return fail(res, 'User not found.');
    if (!canUse(user)) return fail(res, NOT_ALLOWED);
    if (req.query.resolvedFor === 'me') {
        const rows = await graph.query(queryQl(TYPE('c'), { where: { lo_id: { _eq: user._id }, resolved_at: { _is_null: false } }, limit: 500 })).then((r) => r.data?.c ?? []);
        return ok(res, { conflicts: rows.map(({ payload, ...r }) => r) });
    }
    const where = { resolved_at: { _is_null: true } };
    if (req.query.mine === '1' || !isSupervisor(user)) where.lo_id = { _eq: user._id };
    else {
        const branchId = req.query.branchId || user.designatedBranchId;
        if (!branchInScope(await getBranchScope(user), branchId)) return fail(res, 'This branch is outside your scope.');
        where.branch_id = { _eq: branchId };
    }
    const rows = await graph.query(queryQl(TYPE('c'), { where, order_by: [{ reported_at: 'asc' }], limit: 500 })).then((r) => r.data?.c ?? []);
    const names = {};
    for (const id of [...new Set(rows.map((r) => r.lo_id))]) {
        const u = await findUserById(id).catch(() => null);
        names[id] = u ? `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() : id;
    }
    return ok(res, { conflicts: rows.map((r) => ({ ...r, loName: names[r.lo_id] })) });
}

async function act(req, res) {
    const user = await findUserById(req.auth.sub);
    if (!user) return fail(res, 'User not found.');
    if (!canUse(user)) return fail(res, NOT_ALLOWED);
    const { action } = req.body || {};

    if (action === 'report') {
        const items = Array.isArray(req.body.items) ? req.body.items.slice(0, MAX_ITEMS) : [];
        if (!items.length) return ok(res, { saved: 0 });
        const objects = items.filter((i) => i?.requestId && i?.endpoint).map((i) => ({
            request_id: String(i.requestId), lo_id: user._id, branch_id: user.designatedBranchId,
            kind: String(i.kind ?? 'unknown').slice(0, 40), label: i.label ? String(i.label).slice(0, 300) : null,
            endpoint: String(i.endpoint).slice(0, 200), group_id: i.groupId ?? null,
            entry_date: i.entryDate || null, entered_at: i.enteredAt || null,
            message: i.message ? String(i.message).slice(0, 1000) : null, payload: stripPhotos(i.payload),
        }));
        // Same request id reported again: keep the first row (on_conflict do nothing).
        await graph.mutation(insertQl(TYPE('ins'), { objects, on_conflict: { constraint: 'offline_conflicts_pkey', update_columns: [] } }));
        return ok(res, { saved: objects.length });
    }

    if (action === 'resolve') {
        if (!isSupervisor(user)) return fail(res, 'Only a Branch Manager or a supervisor above can resolve these.');
        const { requestId, resolution, note } = req.body;
        if (!['discarded', 're-entered'].includes(resolution)) return fail(res, 'Choose discarded or re-entered.');
        const [row] = await graph.query(queryQl(TYPE('c'), { where: { request_id: { _eq: requestId } }, limit: 1 })).then((r) => r.data?.c ?? []);
        if (!row) return fail(res, 'Not found.');
        if (!branchInScope(await getBranchScope(user), row.branch_id)) return fail(res, 'This entry is outside your scope.');
        if (row.resolved_at) return ok(res, { replayed: true });
        await graph.mutation(updateQl(TYPE('upd'), { where: { request_id: { _eq: requestId } }, set: { resolved_at: moment().toISOString(), resolved_by: user._id, resolution, resolution_note: note ? String(note).slice(0, 500) : null } }));
        await logAudit(req, {
            action: 'OFFLINE_CONFLICT_RESOLVED', category: 'LOR', severity: 'WARNING', branchId: row.branch_id,
            description: `Refused offline entry ${row.label ?? row.kind} from ${row.lo_id}: ${resolution}${note ? ` (${note})` : ''}`,
            metadata: { requestId, kind: row.kind, message: row.message },
        }).catch(() => undefined);
        return ok(res);
    }

    return fail(res, 'Unknown action.');
}
