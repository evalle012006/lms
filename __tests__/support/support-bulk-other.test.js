import { evalFundTransfers, evalClientTransfers, evalManagementBalance } from '@/lib/support-bulk-checks';

test('fund transfers: zero amount, same branch, half-approved', () => {
    const f = evalFundTransfers({ rows: [
        { _id: '1', amount: 0, giverBranchId: 'a', receiverBranchId: 'b' },
        { _id: '2', amount: 100, giverBranchId: 'a', receiverBranchId: 'a' },
        { _id: '3', amount: 100, giverBranchId: 'a', receiverBranchId: 'b', status: 'approved', giverApprovalStatus: 'approved', receiverApprovalStatus: 'pending' },
        { _id: '4', amount: 100, giverBranchId: 'a', receiverBranchId: 'b', status: 'pending' },
        { _id: '5', amount: 0, giverBranchId: 'a', receiverBranchId: 'b', deleted: true },
    ] });
    expect(f.map((x) => x.id)).toEqual(['1', '2', '3']);
});
test('client transfers: group of another branch / missing group', () => {
    const f = evalClientTransfers({ rows: [{ _id: 't', sourceBranchId: 'a', targetBranchId: 'b', sourceGroupId: 'g1', targetGroupId: 'g2' }], groupsById: { g1: { _id: 'g1', name: 'X', branchId: 'a' }, g2: { _id: 'g2', name: 'Y', branchId: 'c' } } });
    expect(f.map((x) => x.field)).toEqual(['targetBranchId']);
    expect(evalClientTransfers({ rows: [{ _id: 't', sourceGroupId: 'zz' }], groupsById: {} })[0].field).toBe('sourceGroupId');
});
test('management lines: breaks in the running balance', () => {
    const mk = (id, d, credit, debit, tb) => ({ _id: id, branch_id: 'a', account_id: 'x', date_added: d, credit, debit, total_balance: tb, transaction_type: 'EE' });
    const f = evalManagementBalance({ rows: [mk('1', '2026-12-01', 100, 0, 100), mk('2', '2026-12-02', 50, 0, 150), mk('3', '2026-12-03', 0, 30, 90), mk('4', '2026-12-04', 0, 10, 80)] });
    expect(f.map((x) => x.id)).toEqual(['3']);
    expect(f[0].expected).toBe(120);
});
