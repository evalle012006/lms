import { applyDelinquentRemark, uncollectedMcbuCsf } from '@/lib/remark-rules';

// weekly row saved as draft: 1 payment of 500 with MCBU 75 collected; start of day: mcbu 1000, balance 5000
const draftRow = (o = {}) => ({
    status: 'active', loanBalance: 4500, activeLoan: 500, targetCollection: 500, paymentCollection: 500,
    noOfPayments: 6, loanTerms: 24, mcbu: 1075, mcbuCol: 75, csf: 100, csfCollection: 0,
    prevData: { loanBalance: 5000, noOfPayments: 5, mcbu: 1000, csf: 100, activeLoan: 500 },
    draft: true, remarks: '', ...o,
});

describe('Delinquent after a Save Draft with a payment', () => {
    test.each(['delinquent', 'excused-hospital'])('%s takes the MCBU collection back and restores balance / payment count', (remark) => {
        const { row, errors } = applyDelinquentRemark(draftRow(), remark, { isDaily: false });
        expect(errors).toEqual([]);
        expect(row.mcbu).toBe(1000);
        expect(row.mcbuCol).toBe(0);
        expect(row.loanBalance).toBe(5000);
        expect(row.noOfPayments).toBe(5);
        expect(row.paymentCollection).toBe(0);
    });
    test('daily behaves the same', () => {
        const { row } = applyDelinquentRemark(draftRow(), 'delinquent', { isDaily: true });
        expect(row.mcbu).toBe(1000);
        expect(row.mcbuCol).toBe(0);
    });
    test('a stale mcbu above the start-of-day baseline is clamped to it', () => {
        // mcbu was left higher than baseline + collection (e.g. collection added twice)
        const { row } = applyDelinquentRemark(draftRow({ mcbu: 1150 }), 'delinquent', { isDaily: false });
        expect(row.mcbu).toBe(1000);
    });
    test('CSF collection is taken back too', () => {
        const { row } = applyDelinquentRemark(draftRow({ csf: 120, csfCollection: 20 }), 'delinquent', { isDaily: false });
        expect(row.csf).toBe(100);
        expect(row.csfCollection).toBe(0);
    });
    test('mcbu is deducted exactly once', () => {
        const once = applyDelinquentRemark(draftRow(), 'delinquent', { isDaily: false }).row;
        const twice = applyDelinquentRemark(once, 'delinquent', { isDaily: false }).row;
        expect(twice.mcbu).toBe(1000);
    });
    test('without prevData it falls back to mcbu - mcbuCol', () => {
        expect(uncollectedMcbuCsf({ mcbu: 575, mcbuCol: 75, csf: 0, csfCollection: 0 }).mcbu).toBe(500);
    });
});

describe('Delinquent variants', () => {
    test('delinquent-offset needs the payment to equal the target and keeps it', () => {
        const ok = applyDelinquentRemark(draftRow(), 'delinquent-offset', { isDaily: false });
        expect(ok.errors).toEqual([]);
        expect(ok.row.paymentCollection).toBe(500);
        expect(ok.row.mispayment).toBe(false);
        const bad = applyDelinquentRemark(draftRow({ paymentCollection: 300 }), 'delinquent-offset', { isDaily: false });
        expect(bad.errors.length).toBe(1);
        expect(bad.row.error).toBe(true);
    });
    test('delinquent-mcbu clears the payment and waits for the MCBU amount', () => {
        const { row, warnings } = applyDelinquentRemark(draftRow(), 'delinquent-mcbu', { isDaily: true });
        expect(row.dcmc).toBe(true);
        expect(row.paymentCollection).toBe(0);
        expect(row.loanBalance).toBe(5000);
        expect(row.mcbu).toBe(1000);
        expect(row.allowMcbuCollection).toBe(true);
        expect(warnings.length).toBe(1);
    });
    test('MCBU not below the loan balance blocks Delinquent', () => {
        const { row, errors } = applyDelinquentRemark(draftRow({ mcbu: 9000, mcbuCol: 0, prevData: { mcbu: 9000 } }), 'delinquent', { isDaily: false });
        expect(errors.length).toBe(1);
        expect(row.error).toBe(true);
    });
});
