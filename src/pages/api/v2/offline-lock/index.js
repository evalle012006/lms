// src/pages/api/v2/offline-lock/index.js
// Staff app offline mode: the LO-day lock (migration mobile 009, lib/offline-lock.js).
//   GET  ?branchId=           active locks of a branch (BM and above; the LO sees only their own)
//   POST { action: 'start', deviceName }            LO turns offline mode on (needs signal)
//   POST { action: 'report', unsentCount }          phone reports unsent entries (branch closing block)
//   POST { action: 'end' }                          LO turns it off; refused while unsent entries remain
//   POST { action: 'release', loId, reason }        supervisor (BM and above) releases a lock, audited
import { apiHandler } from '@/services/api-handler';
import { isAllowed } from '@/services/auth-access';
import { R } from '@/lib/api/role-rules';
import { getBranchScope, branchInScope } from '@/lib/api/access-scope';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { insertQl, queryQl, updateQl } from '@/lib/graph/graph.util';
import { findBranches, findUserById } from '@/lib/graph.functions';
import { getCurrentDate } from '@/lib/date-utils';
import { generateUUID } from '@/lib/utils';
import { logAudit } from '@/lib/audit';
import { isOfflineModeActive } from '@/lib/offline-mode';
import { OFFLINE_LOCK_TYPE, activeLockForLo } from '@/lib/offline-lock';
import moment from 'moment-timezone';

const graph = new GraphProvider();
const TZ = 'Asia/Manila';

export default apiHandler({ get: status, post: act });

const ok = (res, body = {}) => res.status(200).json({ success: true, ...body });
const fail = (res, message, extra = {}) => res.status(200).json({ success: false, error: true, message, ...extra });
// Loan officer and everyone above (branch manager, supervisors, admin). Cashier and finance are out.
const canUse = (u) => isAllowed(u, R.LO_UP);
// Branch manager, supervisors, admin: see a branch's locks and release them.
const isSupervisor = (u) => isAllowed(u, R.BM_SUP);
const NOT_ALLOWED = 'Your role cannot use offline mode.';

async function status(req, res) {
    const user = await findUserById(req.auth.sub);
    if (!user) return fail(res, 'User not found.');
    if (!canUse(user)) return fail(res, NOT_ALLOWED);
    const where = { released_at: { _is_null: true }, expires_at: { _gt: moment().toISOString() } };
    if (isSupervisor(user)) {
        const branchId = req.query.branchId || user.designatedBranchId;
        if (!branchInScope(await getBranchScope(user), branchId)) return fail(res, 'This branch is outside your scope.');
        where.branch_id = { _eq: branchId };
    } else {
        where.lo_id = { _eq: user._id };
    }
    const locks = await graph.query(queryQl(OFFLINE_LOCK_TYPE('ol'), { where, order_by: [{ started_at: 'asc' }] })).then((r) => r.data?.ol ?? []);
    const named = await Promise.all(locks.map(async (l) => {
        const u = await findUserById(l.lo_id).catch(() => null);
        return { ...l, loName: u ? `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() : null };
    }));
    return ok(res, { locks: named });
}

async function act(req, res) {
    const user = await findUserById(req.auth.sub);
    if (!user) return fail(res, 'User not found.');
    if (!canUse(user)) return fail(res, NOT_ALLOWED);
    const { action } = req.body || {};
    const audit = (a, description, extra = {}) => logAudit(req, {
        action: a, category: 'LOR', description, branchId: user.designatedBranchId,
        userName: `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim(), ...extra,
    }).catch(() => undefined);

    if (action === 'start') {
        const existing = await activeLockForLo(user._id);
        if (existing) return ok(res, { lock: existing, replayed: true });
        const [branch] = await findBranches({ _id: { _eq: user.designatedBranchId } });
        const businessDate = moment(getCurrentDate()).format('YYYY-MM-DD');
        // End of the business day; longer only while the branch offline flag is on (calamity).
        let expires = moment.tz(businessDate, TZ).endOf('day');
        const calamity = isOfflineModeActive(branch);
        if (calamity) expires = moment(branch.skipClientFaceVerifyUntil);
        const lock = {
            _id: generateUUID(), lo_id: user._id, branch_id: user.designatedBranchId,
            device_name: String(req.body.deviceName ?? '').slice(0, 120) || null,
            business_date: businessDate, expires_at: expires.toISOString(),
        };
        await graph.mutation(insertQl(OFFLINE_LOCK_TYPE('ins'), { objects: [lock] }));
        await audit('OFFLINE_MODE_STARTED', `Offline mode on until ${expires.tz(TZ).format('YYYY-MM-DD HH:mm')}${calamity ? ' (branch offline flag)' : ''}`, { metadata: { lockId: lock._id } });
        return ok(res, { lock, calamity });
    }

    if (action === 'report') {
        const lock = await activeLockForLo(user._id);
        if (!lock) return ok(res, { lock: null });
        const n = Math.max(0, parseInt(req.body.unsentCount, 10) || 0);
        await graph.mutation(updateQl(OFFLINE_LOCK_TYPE('upd'), { where: { _id: { _eq: lock._id } }, set: { unsent_count: n, reported_at: moment().toISOString() } }));
        return ok(res);
    }

    if (action === 'end') {
        const lock = await activeLockForLo(user._id);
        if (!lock) return ok(res, { lock: null });
        const n = Math.max(0, parseInt(req.body.unsentCount, 10) || 0);
        if (n > 0) return fail(res, 'Send your unsent entries before turning offline mode off.');
        await graph.mutation(updateQl(OFFLINE_LOCK_TYPE('upd'), { where: { _id: { _eq: lock._id } }, set: { unsent_count: 0, reported_at: moment().toISOString(), released_at: moment().toISOString(), released_by: user._id, release_reason: 'ended by LO' } }));
        await audit('OFFLINE_MODE_ENDED', 'Offline mode turned off by the loan officer', { metadata: { lockId: lock._id } });
        return ok(res);
    }

    if (action === 'release') {
        if (!isSupervisor(user)) return fail(res, 'Only a Branch Manager or a supervisor above can release an offline lock.');
        const reason = String(req.body.reason ?? '').trim();
        if (reason.length < 5) return fail(res, 'Please enter the reason (at least 5 characters).');
        const lock = await activeLockForLo(req.body.loId);
        if (!lock) return ok(res, { lock: null });
        if (!branchInScope(await getBranchScope(user), lock.branch_id)) return fail(res, 'This loan officer is outside your scope.');
        await graph.mutation(updateQl(OFFLINE_LOCK_TYPE('upd'), { where: { _id: { _eq: lock._id } }, set: { released_at: moment().toISOString(), released_by: user._id, release_reason: reason.slice(0, 500) } }));
        await audit('OFFLINE_LOCK_RELEASED', `Offline lock of LO ${lock.lo_id} released: ${reason}`, { severity: 'WARNING', metadata: { lockId: lock._id, unsentReported: lock.unsent_count } });
        return ok(res);
    }

    return fail(res, 'Unknown action.');
}
