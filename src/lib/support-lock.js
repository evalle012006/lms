// src/lib/support-lock.js  (server only)
// Group-level edit lock held by the support team while it repairs data. See migration 016.
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl, insertQl, updateQl, deleteQl } from '@/lib/graph/graph.util';
import moment from 'moment-timezone';
import { groupIdsFromRecord, planEditLocks } from '@/lib/support-lock-plan';
import { activeLocksExcept, offlineLockMessageForGroups, OFFLINE_CHECK_FAILED } from '@/lib/offline-lock';

const graph = new GraphProvider();
export const LOCK_MINUTES = 15;
const LOCK_TYPE = createGraphType('support_locks', 'group_id locked_by user_name reason locked_at expires_at');

const active = (l) => l && moment(l.expires_at).isAfter(moment());

export async function getGroupLock(groupId) {
    if (!groupId) return null;
    const rows = await graph.query(queryQl(LOCK_TYPE('lock'), { where: { group_id: { _eq: groupId } }, limit: 1 })).then((r) => r.data?.lock ?? []);
    return active(rows[0]) ? rows[0] : null;
}

/** For the normal save APIs. Returns a message when the group is locked, else null.
 *  The support lock fails OPEN on any error; the offline lock fails CLOSED (a save let through
 *  while an LO is offline would be overwritten or doubled when the phone syncs). */
export async function groupLockMessage(groupId, userId) {
    try {
        const lock = await getGroupLock(groupId);
        if (lock && lock.locked_by !== userId) return `This group is being repaired by support (${lock.user_name || 'support'}). Please try again in a few minutes.`;
    } catch (e) { /* support lock: fail open */ }
    try {
        return await offlineLockMessageForGroups([groupId], userId);
    } catch (e) { return OFFLINE_CHECK_FAILED; }
}

/** Take or renew the lock. Returns { ok, lock } or { ok:false, lock } when someone else holds it. */
export async function acquireGroupLock({ groupId, user, userName, reason }) {
    const current = await getGroupLock(groupId);
    if (current && current.locked_by !== user._id) return { ok: false, lock: current };
    const expires_at = moment().add(LOCK_MINUTES, 'minutes').toISOString();
    const row = { group_id: groupId, locked_by: user._id, user_name: userName, reason: reason || null, locked_at: moment().toISOString(), expires_at };
    const existing = await graph.query(queryQl(LOCK_TYPE('lock'), { where: { group_id: { _eq: groupId } }, limit: 1 })).then((r) => r.data?.lock ?? []);
    if (existing.length) await graph.mutation(updateQl(LOCK_TYPE('upd'), { set: row, where: { group_id: { _eq: groupId } } }));
    else await graph.mutation(insertQl(LOCK_TYPE('ins'), { objects: [row] }));
    return { ok: true, lock: row };
}

// Releasing removes the row (it used to only expire it, which left a stale-looking row in support_locks).
export async function releaseGroupLock({ groupId, userId }) {
    await graph.mutation(deleteQl(LOCK_TYPE('rel'), { group_id: { _eq: groupId }, locked_by: { _eq: userId } }));
}

/** The support editor changes data only while the user holds an active lock on the record's group. Fails OPEN on a lookup error. */
export async function ownLockMessage(groupId, userId) {
    if (!groupId) return null;
    try {
        const lock = await getGroupLock(groupId);
        if (lock && lock.locked_by === userId) return null;
        return lock ? `This group is locked by ${lock.user_name || 'another support user'}. Wait until it is released.` : 'Lock the group first ("Lock group for repair"), then save. The lock keeps BMs and LOs from saving to it meanwhile.';
    } catch (e) { return null; }
}

/** The group a support-edited record belongs to (loans/client carry it, every other record through its loan). */
export async function groupIdForRecord(entity, rec) {
    try {
        if (!rec) return null;
        if ((entity === 'loans' || entity === 'client') && rec.groupId) return rec.groupId;
        const loanId = entity === 'loans' ? rec._id : (rec.loanId ?? rec.loan_id);
        if (!loanId) return rec.groupId ?? null;
        const l = await graph.query(queryQl(createGraphType('loans', '_id groupId')('l'), { where: { _id: { _eq: loanId } }, limit: 1 })).then((r) => r.data?.l ?? []);
        return l[0]?.groupId ?? rec.groupId ?? null;
    } catch (e) { return null; }
}

// ── generic guard for the other write paths ─────────────────────────────────────────────────────────
// The save / revert / approve / transfer / withdrawal APIs name their records differently (groupId, group_id,
// loanId, clientId, ...). Collect whatever ids a request carries, resolve loans and clients to their group, and
// refuse when any of those groups is locked by someone else. One cheap query first: no active lock => nothing else runs.
const GROUP_KEYS = ['groupId', 'group_id', 'sourceGroupId', 'targetGroupId', 'oldGroupId', 'newGroupId'];
const LOAN_KEYS = ['loanId', 'loan_id'];
const CLIENT_KEYS = ['clientId', 'client_id'];
const ANY_LOCK_TYPE = createGraphType('support_locks', 'group_id locked_by user_name expires_at');
const LOAN_GROUP_TYPE = createGraphType('loans', '_id groupId');
const CLIENT_GROUP_TYPE = createGraphType('client', '_id groupId');

function collectIds(body, out = { groups: new Set(), loans: new Set(), clients: new Set() }, depth = 0) {
    if (!body || depth > 3) return out;
    if (Array.isArray(body)) { body.slice(0, 500).forEach((b) => collectIds(b, out, depth + 1)); return out; }
    if (typeof body !== 'object') return out;
    for (const [k, v] of Object.entries(body)) {
        if (typeof v === 'string' && v) {
            if (GROUP_KEYS.includes(k)) out.groups.add(v);
            else if (LOAN_KEYS.includes(k)) out.loans.add(v);
            else if (CLIENT_KEYS.includes(k)) out.clients.add(v);
        } else if (v && typeof v === 'object') collectIds(v, out, depth + 1);
    }
    return out;
}

/** Message when any group touched by this request is locked by another user, else null.
 *  Support lock: fails OPEN on any error. Offline lock: fails CLOSED (see groupLockMessage). */
export async function lockMessageForBody(body, userId, extra = {}) {
    let offlineLocks;
    try { offlineLocks = await activeLocksExcept(userId); } catch (e) { return OFFLINE_CHECK_FAILED; }
    const locks = await graph.query(queryQl(ANY_LOCK_TYPE('locks'), { where: { expires_at: { _gt: moment().toISOString() }, locked_by: { _neq: userId } } }))
        .then((r) => r.data?.locks ?? []).catch(() => []);
    if (!locks.length && !offlineLocks.length) return null;
    const ids = collectIds(body);
    (extra.groupIds ?? []).forEach((g) => g && ids.groups.add(g));
    (extra.loanIds ?? []).forEach((g) => g && ids.loans.add(g));
    (extra.clientIds ?? []).forEach((g) => g && ids.clients.add(g));
    try {
        const [loans, clients] = await Promise.all([
            ids.loans.size ? graph.query(queryQl(LOAN_GROUP_TYPE('l'), { where: { _id: { _in: [...ids.loans] } } })).then((r) => r.data?.l ?? []) : [],
            ids.clients.size ? graph.query(queryQl(CLIENT_GROUP_TYPE('c'), { where: { _id: { _in: [...ids.clients] } } })).then((r) => r.data?.c ?? []) : [],
        ]);
        loans.forEach((l) => l.groupId && ids.groups.add(l.groupId));
        clients.forEach((c) => c.groupId && ids.groups.add(c.groupId));
    } catch (e) {
        if (offlineLocks.length) return OFFLINE_CHECK_FAILED;
        return null;
    }
    const hit = locks.find((l) => ids.groups.has(l.group_id));
    if (hit) return `This group is being repaired by support (${hit.user_name || 'support'}). Please try again in a few minutes.`;
    if (!offlineLocks.length) return null;
    try { return await offlineLockMessageForGroups([...ids.groups], userId); } catch (e) { return OFFLINE_CHECK_FAILED; }
}

// ── lock for ANY support edit ───────────────────────────────────────────────────────────────────────
/** Every group a support-edited record touches (loans/client/rows through their loan; client transfers: source and target). */
export async function groupIdsForRecord(entity, rec) {
    const direct = groupIdsFromRecord(entity, rec);
    if (direct.length && entity !== 'cashCollections') return direct;
    const one = await groupIdForRecord(entity, rec);
    return [...new Set([...(one ? [one] : []), ...direct])];
}

/**
 * Make sure the groups of an edit are locked for the user. Groups nobody holds are locked for the length of the request
 * (released when the response closes) only when autoLock === true (off by default: the support user locks the group first); a group held by someone else always blocks.
 * Returns { message, needsLock } (message null = go ahead). Fails OPEN on a lookup error, like the other lock helpers.
 */
export async function ensureEditLock({ groupIds, user, res, reason, autoLock = false }) {
    const ids = [...new Set((groupIds ?? []).filter(Boolean))];
    if (!ids.length) return { message: null };
    try {
        const locks = {};
        for (const g of ids) locks[g] = await getGroupLock(g);
        const plan = planEditLocks(ids, locks, user._id, { autoLock });
        if (plan.message) return { message: plan.message, needsLock: !!plan.needsLock };
        const userName = `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim();
        const taken = [];
        for (const g of plan.toAcquire) {
            const r = await acquireGroupLock({ groupId: g, user, userName, reason: reason || 'Support edit' });
            if (!r.ok) { for (const t of taken) await releaseGroupLock({ groupId: t, userId: user._id }).catch(() => {}); return { message: `This group is locked by ${r.lock?.user_name || 'another support user'}. Wait until it is released.` }; }
            taken.push(g);
        }
        if (taken.length && res?.once) res.once('close', () => { taken.forEach((g) => releaseGroupLock({ groupId: g, userId: user._id }).catch(() => { /* expires on its own */ })); });
        return { message: null, acquired: taken };
    } catch (e) { return { message: null }; }
}
