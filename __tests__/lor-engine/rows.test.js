import { buildDailyLorRows, buildWeeklyLorRows, lmsLorDeps } from '@/lib/lor-engine';

const settings = { minCsfCollection: 10, minDailyMcbuCollection: 10, minWeeklyMcbuCollection: 50 };
const client = { _id: 'c1', firstName: 'Ana', lastName: 'Cruz', middleName: '', status: 'active', groupLeader: false, delinquent: false };
const group = { _id: 'g1', name: 'OWL', occurence: 'daily', day: 'wednesday' };

// An active loan with no collection yet today: the common "open register" case.
const activeLoan = (extra = {}) => ({
    _id: 'loan1', loanId: 'loan1', client, group, groupId: 'g1', groupName: 'OWL', branchId: 'b1', loId: 'lo1', clientId: 'c1',
    slotNo: 1, loanCycle: 2, loanTerms: 60, status: 'active', activeLoan: 120, amountRelease: 7200, loanBalance: 7200,
    noOfPayments: 0, mispayment: 0, excess: 0, mcbu: 970, mcbuCol: 0, csf: 0, pastDue: 0, history: null,
    current: [], currentRelease: [], fullPayment: [], mcbuWithdrawalList: [], ...extra,
});

const response = (rows, pending = []) => ({ success: true, data: { collection: rows, tomorrowPending: pending } });
const ctx = { date: undefined, type: 'current', currentDate: '2026-12-09', csfEnabledNow: true, transactionSettings: settings, loanState: undefined, dayName: 'wednesday', isWeekend: false, isHoliday: false };

describe('lor-engine row builders', () => {
    test('daily: an active loan becomes one editable row', () => {
        const { rows, effects, groupIsClosed } = buildDailyLorRows(response([activeLoan()]), ctx, lmsLorDeps);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ slotNo: 1, fullName: 'Cruz, Ana', loanBalance: 7200, targetCollection: 120, mcbu: 970, status: 'active' });
        expect(rows[0].csfIn).toBe(10); // CSF on, no group leader: CSF In defaults to the minimum
        expect(groupIsClosed).toBe(false);
        expect(effects.editMode).toBe(true);
        expect(effects.hasGroupLeader).toBe(false);
    });

    test('daily: a past date is read-only', () => {
        const { effects, groupIsClosed } = buildDailyLorRows(response([activeLoan({ status: 'active' })]), { ...ctx, date: '2026-12-01', type: 'filter' }, lmsLorDeps);
        expect(groupIsClosed).toBe(true);
        expect(effects.editMode).toBe(false);
    });

    test('daily: empty group closes the summary', () => {
        const { rows, effects } = buildDailyLorRows(response([]), ctx, lmsLorDeps);
        expect(rows).toEqual([]);
        expect(effects).toMatchObject({ editMode: false, groupSummaryIsClose: true });
    });

    test('weekly: active loan on the collection day', () => {
        const wGroup = { ...group, occurence: 'weekly' };
        const { rows, effects } = buildWeeklyLorRows(response([activeLoan({ group: wGroup, loanTerms: 24 })]), ctx, lmsLorDeps);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ slotNo: 1, loanBalance: 7200 });
        expect(effects.editMode).toBe(true);
    });

    test('weekly: not the group day is read-only', () => {
        const wGroup = { ...group, occurence: 'weekly', day: 'monday' };
        const { effects } = buildWeeklyLorRows(response([activeLoan({ group: wGroup, loanTerms: 24 })]), ctx, lmsLorDeps);
        expect(effects.editMode).toBe(false);
    });
});
