// src/lib/offline-lock.js  (server only)
// LO-day offline lock (staff app offline mode, migration mobile 009). While an LO is offline,
// nobody else may enter collections for that LO's groups. Supervisors (BM and above) can release it.
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import moment from 'moment';

const graph = new GraphProvider();
export const OFFLINE_LOCK_FIELDS = '_id lo_id branch_id device_name business_date started_at expires_at unsent_count reported_at released_at released_by release_reason';
export const OFFLINE_LOCK_TYPE = createGraphType('lo_offline_locks', OFFLINE_LOCK_FIELDS);
const GROUP_LO_TYPE = createGraphType('groups', '_id loanOfficerId');

// Active until released. Past its expiry it stays active while the phone last reported unsent
// entries (multi-day / phone off overnight): otherwise others could save over the LO's groups
// before the phone syncs. The BM release is the way out (lost phone).
const activeWhere = () => ({
    released_at: { _is_null: true },
    _or: [{ expires_at: { _gt: moment().toISOString() } }, { unsent_count: { _gt: 0 } }],
});

/** Shown when the offline-lock check itself fails: blocked, not let through (fail closed). */
export const OFFLINE_CHECK_FAILED = 'Could not check whether the loan officer is working offline. Please try again in a moment.';

export async function activeLocksExcept(userId) {
    return graph.query(queryQl(OFFLINE_LOCK_TYPE('ol'), { where: userId ? { ...activeWhere(), lo_id: { _neq: userId } } : activeWhere() }))
        .then((r) => r.data?.ol ?? []);
}

export async function activeLockForLo(loId) {
    const rows = await graph.query(queryQl(OFFLINE_LOCK_TYPE('ol'), { where: { ...activeWhere(), lo_id: { _eq: loId } }, limit: 1 }))
        .then((r) => r.data?.ol ?? []);
    return rows[0] ?? null;
}

const message = () => 'The loan officer for this group is working offline in the staff app. Entries are blocked until they sync, or a Branch Manager releases the offline lock.';

/** Message when any of these groups belongs to an LO who is offline (and the caller is not that LO), else null. */
export async function offlineLockMessageForGroups(groupIds, userId) {
    const ids = [...new Set((groupIds || []).filter(Boolean))];
    if (!ids.length) return null;
    const locks = await activeLocksExcept(userId);
    if (!locks.length) return null;
    const groups = await graph.query(queryQl(GROUP_LO_TYPE('g'), { where: { _id: { _in: ids } } })).then((r) => r.data?.g ?? []);
    const offlineLos = new Set(locks.map((l) => l.lo_id));
    return groups.some((g) => offlineLos.has(g.loanOfficerId)) ? message() : null;
}
