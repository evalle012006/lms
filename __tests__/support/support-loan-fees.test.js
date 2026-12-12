import { expectedFees, releaseRow, checkLoanFees } from '@/lib/support-loan-fees';
const settings = { admissionFee: 100, lrfRate: 0.01, cbhbFee: 20, addHospitalization: 5, otherPassbookFee: 10, otherPictureFee: 15 };
test('cycle 1 vs 2 rules', () => {
    expect(expectedFees({ loanCycle: 1, principalLoan: 10000, settings })).toEqual({ admissionCollection: 100, lrfCollection: 100, cbhbCollection: 20, addHospitalization: 5, otherPassbookCollection: 10, otherPictureCollection: 15 });
    expect(expectedFees({ loanCycle: 2, principalLoan: 10000, settings })).toMatchObject({ admissionCollection: 0, otherPictureCollection: 0, lrfCollection: 100 });
});
test('release row = oldest row', () => {
    expect(releaseRow([{ _id: 'b', dateAdded: '2026-12-02' }, { _id: 'a', dateAdded: '2026-12-01' }, { _id: 'r', dateAdded: '2026-11-01', status: 'reject' }])._id).toBe('a');
});
test('row missing the fees the loan has', () => {
    const loan = { _id: 'l', loanCycle: 1, principalLoan: 10000, status: 'active', admissionCollection: 100, lrfCollection: 100, cbhbCollection: 20, addHospitalization: 5, otherPassbookCollection: 10, otherPictureCollection: 15 };
    const r = checkLoanFees({ loan, rows: [{ _id: 'c1', dateAdded: '2026-12-01', admissionCollection: 0, lrfCollection: 0, cbhbCollection: 20, addHospitalization: 5, otherPassbookCollection: 10, otherPictureCollection: 15 }], settings });
    expect(r.findings.map((f) => `${f.rule}:${f.field}`)).toEqual(['row-vs-loan:admissionCollection', 'row-vs-loan:lrfCollection']);
    expect(r.findings[0]).toMatchObject({ entity: 'cashCollections', id: 'c1', expected: 100, fixable: true });
});
test('loan breaks the rules (reloaner charged admission)', () => {
    const loan = { _id: 'l', loanCycle: 3, principalLoan: 5000, status: 'active', admissionCollection: 100, lrfCollection: 50, cbhbCollection: 20, addHospitalization: 5, otherPassbookCollection: 10, otherPictureCollection: 0 };
    const row = { _id: 'c', dateAdded: '2026-12-01', ...Object.fromEntries(['admissionCollection', 'lrfCollection', 'cbhbCollection', 'addHospitalization', 'otherPassbookCollection', 'otherPictureCollection'].map((f) => [f, loan[f]])) };
    const r = checkLoanFees({ loan, rows: [row], settings });
    expect(r.findings).toHaveLength(1); expect(r.findings[0]).toMatchObject({ rule: 'loan-vs-rules', field: 'admissionCollection', expected: 0, entity: 'loans' });
});
test('no rows: error unless pending', () => {
    expect(checkLoanFees({ loan: { _id: 'l', status: 'active' }, rows: [], settings }).findings[0].rule).toBe('no-row');
    expect(checkLoanFees({ loan: { _id: 'l', status: 'pending' }, rows: [], settings }).findings).toEqual([]);
});
