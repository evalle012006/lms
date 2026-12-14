import { classifyCases, summariseCases } from '@/lib/support-case-stats';
const c = (o) => ({ _id: 'C', status: 'open', concern_type: 'mcbu', branch_code: 'B023', case_date: '2026-12-11', loan_id: 'L1', client_name: 'ANA', group_name: 'G', ...o });

test('the same loan, day and concern is a duplicate; another day inside two weeks is only a recent repeat', () => {
    const cand = { loanId: 'L1', date: '2026-12-11', concern: 'mcbu' };
    const r = classifyCases([c({ _id: 'A' }), c({ _id: 'B', case_date: '2026-12-05' }), c({ _id: 'Z', case_date: '2026-10-01' })], cand);
    expect(r.same.map((x) => x._id)).toEqual(['A']); expect(r.recent.map((x) => x._id)).toEqual(['B']);
});
test('another concern, another loan, or a cancelled case never counts', () => {
    const cand = { loanId: 'L1', date: '2026-12-11', concern: 'mcbu' };
    const r = classifyCases([c({ _id: 'A', concern_type: 'csf' }), c({ _id: 'B', loan_id: 'L2' }), c({ _id: 'C2', status: 'cancelled' })], cand);
    expect(r.same).toEqual([]); expect(r.recent).toEqual([]);
});
test('with no loan the group and client name decide', () => {
    const cand = { date: '2026-12-11', concern: 'slots', branchCode: 'B023', group: 'g', client: 'Ana' };
    expect(classifyCases([c({ _id: 'A', concern_type: 'slots', loan_id: null, client_id: null })], cand).same).toHaveLength(1);
});
test('summary per branch counts statuses and concerns, and per loan officer separates the officers', () => {
    const now = new Date('2026-12-14T00:00:00Z');
    const cases = [
        c({ _id: '1', status: 'done', created_at: '2026-12-10T00:00:00Z', closed_at: '2026-12-10T04:00:00Z', lo_name: 'LO1' }),
        c({ _id: '2', status: 'open', created_at: '2026-12-08T00:00:00Z', lo_name: 'LO2', loan_id: 'L2' }),
        c({ _id: '3', status: 'not-handled', branch_code: 'B100', concern_type: 'branch-money', lo_name: 'LO9', loan_id: 'L3' }),
    ];
    const b = summariseCases(cases, { by: 'branch', now });
    expect(b.rows[0]).toMatchObject({ key: 'B023', total: 2, open: 1, done: 1, avgCloseHours: 4, oldestOpenDays: 6 });
    expect(b.totals).toMatchObject({ total: 3, notHandled: 1 });
    expect(summariseCases(cases, { by: 'lo', now }).rows.map((r) => r.label).sort()).toEqual(['LO1', 'LO2', 'LO9']);
});
test('a client reported again and again is listed as a repeat', () => {
    const r = summariseCases([c({ _id: '1' }), c({ _id: '2', concern_type: 'csf' }), c({ _id: '3', loan_id: 'L9', client_name: 'BEN' })]);
    expect(r.repeats).toEqual([expect.objectContaining({ client: 'ANA', n: 2 })]);
});
