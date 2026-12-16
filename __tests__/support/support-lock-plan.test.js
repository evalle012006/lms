import { groupIdsFromRecord, planEditLocks } from '@/lib/support-lock-plan';

test('client transfers touch both groups; branch-level records none', () => {
    expect(groupIdsFromRecord('transferClients', { sourceGroupId: 'a', targetGroupId: 'b' })).toEqual(['a', 'b']);
    expect(groupIdsFromRecord('transferClients', { sourceGroupId: 'a', targetGroupId: 'a' })).toEqual(['a']);
    expect(groupIdsFromRecord('fund_transfer', { giverBranchId: 'x' })).toEqual([]);
    expect(groupIdsFromRecord('loans', { groupId: 'g' })).toEqual(['g']);
});
test('a group nobody holds is locked for the save by default', () => {
    expect(planEditLocks(['g'], {}, 'u1')).toEqual({ message: null, toAcquire: ['g'] });
});
test('my own lock is kept, someone else\'s blocks', () => {
    expect(planEditLocks(['g'], { g: { locked_by: 'u1' } }, 'u1')).toEqual({ message: null, toAcquire: [] });
    expect(planEditLocks(['g'], { g: { locked_by: 'u2', user_name: 'Ana' } }, 'u1').message).toMatch(/locked by Ana/);
});
test('any blocked group blocks the whole edit', () => {
    expect(planEditLocks(['a', 'b'], { b: { locked_by: 'u2' } }, 'u1').message).toBeTruthy();
});
test('autoLock false demands an existing lock', () => {
    const r = planEditLocks(['g'], {}, 'u1', { autoLock: false });
    expect(r.needsLock).toBe(true); expect(r.message).toMatch(/Lock the group first/);
    expect(planEditLocks(['g'], { g: { locked_by: 'u1' } }, 'u1', { autoLock: false }).message).toBeNull();
});
