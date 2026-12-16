import { analyzeTransaction } from '@/lib/support-analyze';
import { evalLoanFees } from '@/lib/support-loan-fees';
import { BULK_CHECKS, isAllowedFix } from '@/lib/support-bulk-checks';

const settings = { admissionFee: 100, lrfRate: 0.01, cbhbFee: 50, addHospitalization: 20, otherPassbookFee: 10, otherPictureFee: 5 };
const loan = { _id: 'L1', clientId: 'c1', groupId: 'g1', status: 'active', loanCycle: 1, principalLoan: 10000, fullName: 'Ana', groupName: 'G1', admissionCollection: 100, lrfCollection: 100, cbhbCollection: 50, addHospitalization: 20, otherPassbookCollection: 10, otherPictureCollection: 5, loanBalance: 5000, amountRelease: 9000, loanTerms: 60, activeLoan: 150 };
const release = { _id: 'R1', loanId: 'L1', dateAdded: '2026-12-01', status: 'active', draft: false, admissionCollection: 0, lrfCollection: 100, cbhbCollection: 50, addHospitalization: 20, otherPassbookCollection: 10, otherPictureCollection: 5 };
const group = { _id: 'g1', branchId: 'b1', loanOfficerId: 'lo1' };

test('Analyze reports a release row that lacks the loan\'s fee, marked safe to fix', () => {
    const r = analyzeTransaction({ row: release, loan, group, client: { _id: 'c1', fullName: 'Ana' }, rows: [release], today: '2026-12-12', feeSettings: settings });
    const fee = r.issues.find((i) => i.rule === 'fees.row-vs-loan');
    expect(fee).toMatchObject({ entity: 'cashCollections', id: 'R1', field: 'admissionCollection', current: 0, expected: 100, auto: true });
    expect(r.counts.auto).toBeGreaterThan(0);
});
test('without settings the fee checks are skipped; a loan that differs from the rules is review only', () => {
    expect(analyzeTransaction({ row: release, loan, group, rows: [release], today: '2026-12-12' }).issues.some((i) => String(i.rule).startsWith('fees.'))).toBe(false);
    const odd = { ...loan, lrfCollection: 7 };
    const r = analyzeTransaction({ row: { ...release, lrfCollection: 7 }, loan: odd, group, rows: [{ ...release, lrfCollection: 7 }], today: '2026-12-12', feeSettings: settings });
    const rules = r.issues.find((i) => i.rule === 'fees.loan-vs-rules');
    expect(rules).toMatchObject({ entity: 'loans', review: true, auto: false });
});
test('owners are fixed before rows and loans', () => {
    const r = analyzeTransaction({ row: { ...release, groupId: 'other', admissionCollection: 0 }, loan, group, rows: [release], today: '2026-12-12', feeSettings: settings });
    const steps = r.issues.filter((i) => i.severity === 'error').map((i) => i.step);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(r.issues.find((i) => i.field === 'groupId').step).toBe(1);
});
test('bulk loan-fees: only the release row fee is fixable', () => {
    const f = evalLoanFees({ loans: [loan], releaseRows: { L1: release }, settings });
    const fix = f.filter((x) => x.fixable);
    expect(fix).toHaveLength(1);
    expect(fix[0]).toMatchObject({ entity: 'cashCollections', id: 'R1', rowId: 'R1', field: 'admissionCollection', expected: 100, rule: 'fees.row-vs-loan' });
    expect(new Set(f.map((x) => x.key)).size).toBe(f.length);
});
test('bulk loan-fees needs an LO and allows only the fee fields on rows', () => {
    expect(BULK_CHECKS['loan-fees'].requiresLo).toBe(true);
    expect(isAllowedFix('loan-fees', 'cashCollections', 'admissionCollection')).toBe(true);
    expect(isAllowedFix('loan-fees', 'cashCollections', 'loanBalance')).toBe(false);
    expect(isAllowedFix('loan-fees', 'loans', 'admissionCollection')).toBe(false);
});
test('a loan without any row is listed, not fixable', () => {
    const f = evalLoanFees({ loans: [loan], releaseRows: {}, settings });
    expect(f).toHaveLength(1); expect(f[0].fixable).toBe(false);
});

test('loan-vs-rows items are auto-fixable, and only exist for the loan\'s newest saved row', () => {
    const r1 = { ...release, _id: 'R1', dateAdded: '2026-12-01', loanBalance: 8000, paymentCollection: 150, mcbu: 50 };
    const r2 = { ...release, _id: 'R2', dateAdded: '2026-12-02', loanBalance: 7850, paymentCollection: 150, mcbu: 100 };
    const latest = analyzeTransaction({ row: r2, prevRow: r1, loan: { ...loan, loanBalance: 1, mcbu: 0 }, group, rows: [r2, r1], today: '2026-12-12' });
    const syncs = latest.issues.filter((i) => i.reconcile);
    expect(syncs.length).toBeGreaterThan(0);
    expect(syncs.every((i) => i.auto)).toBe(true);
    const older = analyzeTransaction({ row: r1, prevRow: null, loan: { ...loan, loanBalance: 1, mcbu: 0 }, group, rows: [r2, r1], today: '2026-12-12' });
    expect(older.issues.some((i) => i.reconcile)).toBe(false);
});

test('other rows with different group / branch / officer are listed for review, never auto', () => {
    const old = { ...release, _id: 'R0', dateAdded: '2026-11-01', groupId: 'g1', branchId: 'b1', loId: 'oldLo' };
    const cur = { ...release, _id: 'R9', dateAdded: '2026-12-02', groupId: 'g1', branchId: 'b1', loId: 'lo1' };
    const r = analyzeTransaction({ row: cur, loan, group, rows: [cur, old], today: '2026-12-12' });
    const o = r.issues.find((i) => i.rule === 'cashCollections.ids-other-row');
    expect(o).toMatchObject({ id: 'R0', field: 'loId', expected: 'lo1', review: true, auto: false });
});

test('a closed / offset loan reset to cycle 0 does not flag its rows\' cycle', () => {
    const r = analyzeTransaction({ row: { ...release, loanCycle: 1, status: 'closed' }, loan: { ...loan, status: 'closed', loanCycle: 0 }, group, rows: [release], today: '2026-12-12' });
    expect(r.issues.some((i) => i.field === 'loanCycle')).toBe(false);
});
