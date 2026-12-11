import { checkPaymentField } from '@/lib/lor-engine/field-check';

const deps = { resolveCsfMcbuAddOn: () => 0, resolveWeeklyMcbuMinimum: () => 0, LOR_NO_CSF_IN_REMARKS: [] };
const ctx = { csfEnabled: false, transactionSettings: { minDailyMcbuCollection: 20, minCsfCollection: 10 }, last5DaysOfTheMonth: [], currentDate: '2026-12-10' };
const rows = [{ slotNo: 1, paymentCollection: 100, activeLoan: 100, remarks: null }, { slotNo: 2 }];

describe('lor-engine field check', () => {
    test('MCBU below the minimum', () => {
        const r = checkPaymentField('daily', rows, 0, 'mcbuCol', '10', ctx, deps);
        expect(r.message).toBe('Error occured. Minimum MCBU collection is 20.');
        expect(r.data[0].mcbuError).toBe(true);
    });
    test('MCBU not a multiple of 5', () => {
        expect(checkPaymentField('daily', rows, 0, 'mcbuCol', '22', ctx, deps).message).toMatch(/divisible by 5/);
    });
    test('MCBU ok', () => {
        const r = checkPaymentField('daily', rows, 0, 'mcbuCol', '25', ctx, deps);
        expect(r.message).toBeNull();
        expect(r.data[0].mcbuError).toBe(false);
    });
    test('CSF below the minimum', () => {
        expect(checkPaymentField('daily', rows, 0, 'csfCol', '5', ctx, deps).message).toBe('Error occured. Minimum CSF collection is 10.');
    });
});
