// src/lib/support-lock-plan.js  (pure)
// Which groups an edit touches, and what to do about their locks. The server helper (support-lock.js) feeds this with
// the current locks and then acquires / releases. Kept pure so it can be tested without a database.

/** Group ids that can be read straight off a record, without a lookup (loans / client / rows carry groupId; client transfers carry two). */
export function groupIdsFromRecord(entity, rec) {
    if (!rec) return [];
    const ids = [rec.groupId, rec.group_id, rec.sourceGroupId, rec.targetGroupId].filter((g) => typeof g === 'string' && g);
    return [...new Set(ids)];
}

/**
 * @param {string[]} groupIds groups the edit touches
 * @param {Record<string, {locked_by:string, user_name?:string}|null>} locks active lock per group id
 * @param {string} userId the support user
 * @param {{autoLock?:boolean}} opts autoLock (default true): groups nobody holds are locked for the length of the save
 * @returns {{ message: string|null, needsLock?: boolean, toAcquire: string[] }}
 */
export function planEditLocks(groupIds, locks, userId, { autoLock = true } = {}) {
    const toAcquire = [];
    for (const g of groupIds) {
        const lock = locks[g] ?? null;
        if (lock && lock.locked_by !== userId) return { message: `This group is locked by ${lock.user_name || 'another support user'}. Wait until it is released.`, toAcquire: [] };
        if (!lock) toAcquire.push(g);
    }
    if (toAcquire.length && autoLock === false) {
        return { message: 'Lock the group first ("Lock group for repair"), then save. The lock keeps BMs and LOs from saving to it meanwhile.', needsLock: true, toAcquire: [] };
    }
    return { message: null, toAcquire };
}
