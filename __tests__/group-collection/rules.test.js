import { buildCollectionPayload, checkCollectionDay } from '@/lib/group-leader-collection';

const settings = { minDailyMcbuCollection: 5, minWeeklyMcbuCollection: 20, minWeeklyMcbuCollectionAccelerated: 30, minCsfCollection: 10 };
const loan = { activeLoan: 100 };
const daily = { occurence: 'daily' };
const weekly = { occurence: 'weekly', weeklyScheduleType: 'standard' };
const base = { loan, settings, csfEnabled: true, isLeaderRow: false };

describe('buildCollectionPayload', () => {
    test('rejects zero payment', () => {
        expect(buildCollectionPayload({ ...base, group: daily, paymentCollection: 0 }).code).toBe('PAYMENT_REQUIRED');
    });
    test('rejects payment that is not a whole multiple', () => {
        expect(buildCollectionPayload({ ...base, group: daily, paymentCollection: 150 }).code).toBe('PAYMENT_NOT_MULTIPLE_OF_ACTIVE_LOAN');
    });
    test('daily MCBU is computed and the caller value ignored; flags always false', () => {
        const r = buildCollectionPayload({ ...base, group: daily, paymentCollection: 200, mcbuCol: 999 });
        expect(r.ok).toBe(true);
        expect(r.payload.mcbuCol).toBe(10);
        expect(r.payload.mcbuWithdrawFlag).toBe(false);
        expect(r.payload.offsetTransFlag).toBe(false);
    });
    test('CSF refused on a member row, allowed on the leader row', () => {
        expect(buildCollectionPayload({ ...base, group: daily, paymentCollection: 100, csfCollection: 10 }).code).toBe('CSF_NOT_ALLOWED');
        const r = buildCollectionPayload({ ...base, isLeaderRow: true, group: daily, paymentCollection: 100, csfCollection: 10 });
        expect(r.ok).toBe(true);
        expect(r.payload.csfCollection).toBe(10);
    });
    test('CSF refused when disabled for the group', () => {
        expect(buildCollectionPayload({ ...base, isLeaderRow: true, csfEnabled: false, group: daily, paymentCollection: 100, csfCollection: 10 }).code).toBe('CSF_DISABLED');
    });
    test('CSF below minimum / not divisible', () => {
        const b = { ...base, isLeaderRow: true, group: daily, paymentCollection: 100 };
        expect(buildCollectionPayload({ ...b, csfCollection: 5 }).code).toBe('CSF_BELOW_MINIMUM');
        expect(buildCollectionPayload({ ...b, csfCollection: 12 }).code).toBe('CSF_NOT_DIVISIBLE');
    });
    test('weekly MCBU enforces minimum', () => {
        expect(buildCollectionPayload({ ...base, group: weekly, paymentCollection: 100, mcbuCol: 5 }).code).toBe('MCBU_BELOW_MINIMUM');
    });
    test('negative amounts rejected', () => {
        expect(buildCollectionPayload({ ...base, group: daily, paymentCollection: 100, csfCollection: -5 }).code).toBe('INVALID_AMOUNT');
    });
});

describe('checkCollectionDay', () => {
    test('daily: weekend and holiday blocked', () => {
        expect(checkCollectionDay({ occurence: 'daily', dayName: 'Saturday', monthDay: '12-13' }).ok).toBe(false);
        expect(checkCollectionDay({ occurence: 'daily', dayName: 'Friday', monthDay: '12-25', holidays: [{ date: '12-25' }] }).ok).toBe(false);
        expect(checkCollectionDay({ occurence: 'daily', dayName: 'Friday', monthDay: '12-11' }).ok).toBe(true);
    });
    test('weekly: off-day blocked (no flagged types for leaders)', () => {
        expect(checkCollectionDay({ occurence: 'weekly', groupDay: 'Monday', dayName: 'Tuesday', monthDay: '12-09' }).code).toBe('REGULAR_COLLECTION_NOT_ALLOWED');
        expect(checkCollectionDay({ occurence: 'weekly', groupDay: 'Monday', dayName: 'Monday', monthDay: '12-08' }).ok).toBe(true);
    });
});
