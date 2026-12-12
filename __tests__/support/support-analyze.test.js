import { analyzeTransaction } from '../../src/lib/support-analyze';

const group = { _id: 'g1', branchId: 'b1', loanOfficerId: 'lo1' };
const loan = { _id: 'l1', clientId: 'c1', groupId: 'g1', branchId: 'b1', loId: 'lo1', status: 'active', amountRelease: 6000, activeLoan: 100, loanTerms: '60', loanBalance: 5000, principalLoan: 5000, slotNo: 1, loanCycle: 2, fullName: 'Ana Cruz', mcbu: 0, csf: 0, noOfPayments: 1, advanceDays: 0, pastDue: 0, mcbuCollection: 15, csfCollection: 0 };
const client = { _id: 'c1', fullName: 'Ana  Cruz', groupId: 'g1', branchId: 'b1', loId: 'lo1', status: 'active' };
const row = { _id: 'r1', loanId: 'l1', clientId: 'c1', groupId: 'g1', branchId: 'b1', loId: 'lo1', slotNo: 1, loanCycle: 2, status: 'active', draft: false, paymentCollection: 100, activeLoan: 100, loanBalance: 5000, mcbu: 0, csf: 0, noOfPayments: 1, advanceDays: 0, pastDue: 0, mcbuCol: 15, csfCollection: 0, dateAdded: '2026-11-25' };
const base = { row, loan, group, client, rows: [row], today: '2026-11-25' };
const fields = (r) => r.issues.map((i) => `${i.entity}.${i.field}`);

test('clean data has no issues', () => { expect(analyzeTransaction(base).issues).toEqual([]); });
test('wrong ids on row, loan and client are repairable from the group', () => {
    const r = analyzeTransaction({ ...base, row: { ...row, loId: 'x', groupId: 'g9' }, loan: { ...loan, branchId: 'b9' }, client: { ...client, loId: 'x2' } });
    expect(fields(r)).toEqual(expect.arrayContaining(['cashCollections.loId', 'cashCollections.groupId', 'loans.branchId', 'client.loId']));
    expect(r.issues.find((i) => i.entity === 'cashCollections' && i.field === 'loId')).toMatchObject({ expected: 'lo1', repairable: true });
});
test('payment that is not a multiple of the installment is an error', () => {
    const r = analyzeTransaction({ ...base, row: { ...row, paymentCollection: 105 } });
    expect(r.issues.find((i) => i.field === 'paymentCollection')?.severity).toBe('error');
});
test('balance not following the previous row is flagged for review', () => {
    const r = analyzeTransaction({ ...base, prevRow: { loanBalance: 5300, dateAdded: '2026-11-24' } });
    expect(r.issues.find((i) => i.field === 'loanBalance')).toMatchObject({ expected: 5200, repairable: true, review: true });
});
test('stale draft and completed-with-balance', () => {
    expect(analyzeTransaction({ ...base, row: { ...row, draft: true, dateAdded: '2026-11-20' } }).issues.some((i) => i.field === 'draft')).toBe(true);
    expect(analyzeTransaction({ ...base, loan: { ...loan, status: 'completed', loanBalance: 50 } }).counts.error).toBeGreaterThan(0);
});

import { remarkOptions, canonicalRemark, sameValue, normalizeValue, ENTITIES } from '../../src/lib/support-edit-config';
import { validateEdit } from '../../src/lib/support-edit-validate';

describe('remarks follow the group occurence like the register', () => {
    const def = ENTITIES.cashCollections.fields.remarks;
    test('daily vs weekly lists', () => {
        expect(remarkOptions('daily').map((o) => o.value)).toContain('reloaner-cont');
        expect(remarkOptions('weekly').map((o) => o.value)).toContain('reloaner');
        expect(remarkOptions('weekly').map((o) => o.value)).not.toContain('reloaner-cont');
        expect(remarkOptions('daily').some((o) => o.value === '')).toBe(false);
    });
    test('stored as { label, value }; compare by value; blank is ""', () => {
        expect(normalizeValue(def, 'excused-death')).toEqual({ label: 'Excused - Death of Clients/Family Member', value: 'excused-death' });
        expect(normalizeValue(def, null)).toBe('');
        expect(sameValue(def, { label: 'x', value: 'past due' }, 'past due')).toBe(true);
        expect(sameValue(def, '', null)).toBe(true);
        expect(canonicalRemark({ value: 'delinquent' }).label).toBe('Delinquent');
    });
    test('a remark from the other register is rejected', () => {
        const before = { _id: 'r', occurence: 'weekly', paymentCollection: 0, status: 'active' };
        const r = validateEdit({ entity: 'cashCollections', before, changes: [{ field: 'remarks', before: '', after: { label: 'Reloaner', value: 'reloaner-cont' } }], ctx: {} });
        expect(r.errors.some((e) => e.field === 'remarks')).toBe(true);
        const ok = validateEdit({ entity: 'cashCollections', before, changes: [{ field: 'remarks', before: '', after: { label: 'Reloaner', value: 'reloaner' } }], ctx: {} });
        expect(ok.errors.some((e) => e.field === 'remarks')).toBe(false);
    });
});

test('register-only remarks sit with their related remarks', () => {
    const v = remarkOptions('daily').map((o) => o.value);
    expect(v.indexOf('offset-delinquent')).toBe(v.indexOf('offset-good') + 1);
    expect(v.indexOf('reloaner-wd')).toBe(v.indexOf('reloaner-cont') + 1);
});

test('analyze flags LOR rule: offset remark on active row/loan', () => {
  const { analyzeTransaction } = require('@/lib/support-analyze');
  const row = { _id: 'r1', status: 'active', draft: false, loanBalance: 100, paymentCollection: 0, remarks: { value: 'offset-good', label: 'x' }, closeRemarks: '' };
  const loan = { _id: 'l1', status: 'active', loanBalance: 100, groupId: 'g' };
  const r = analyzeTransaction({ row, loan, group: { _id: 'g', occurence: 'weekly' }, today: '2026-11-28' });
  expect(r.issues.some((i) => i.field === 'closeRemarks' && i.severity === 'error')).toBe(true);
  expect(r.issues.some((i) => i.field === 'status' && /offset/i.test(i.message))).toBe(true);
});

describe('name differences', () => {
    test('a different name is not reported while the loan points to the same client', () => {
        const r = analyzeTransaction({ ...base, loan: { ...loan, fullName: 'AGBON, MARQUEZ, LEOGENE' }, client: { ...client, fullName: 'MARQUEZ, LEOGENE AGBON' } });
        expect(r.issues.find((i) => i.field === 'fullName')).toBeUndefined();
    });
    test('a different clientId is still an error', () => {
        const r = analyzeTransaction({ ...base, loan: { ...loan, clientId: 'other' }, client });
        expect(r.issues.find((i) => i.field === 'clientId')).toMatchObject({ severity: 'error' });
    });
});

describe('reloan carry-over of MCBU / CSF', () => {
    // reloan: the client carried 3040 MCBU and 160 CSF in; the loan's own rows add 445 / 365
    const mk = (id, date, mcbu, mcbuCol, csf, csfCollection) => ({ ...row, _id: id, dateAdded: date, mcbu, mcbuCol, csf, csfCollection, paymentCollection: 100, loanBalance: 4000 });
    const newest = mk('r3', '2026-12-01', 3485, 200, 525, 200);
    const rows3 = [newest, mk('r2', '2026-11-30', 3285, 100, 325, 100), mk('r1', '2026-11-29', 3185, 145, 225, 65)];
    const reloan = { ...loan, loanCycle: 2, mcbuCollection: 3485, csfCollection: 525, mcbu: 3485, csf: 525, loanBalance: 4000, noOfPayments: 1, advanceDays: 0, pastDue: 0 };
    const run = (over = {}) => analyzeTransaction({ ...base, row: newest, rows: rows3, loan: { ...reloan, ...over }, prevLoan: { _id: 'p1', loanCycle: 1, mcbuCollection: 3040 } });
    test('difference equal to the carried-over opening balance is info, not a warning', () => {
        const r = run();
        expect(r.issues.some((i) => i.field === 'mcbuCollection' && i.severity === 'warning')).toBe(false);
        expect(r.issues.find((i) => i.field === 'mcbuCollection')?.severity).toBe('info');
        expect(r.issues.some((i) => i.field === 'csfCollection' && i.severity === 'warning')).toBe(false);
    });
    test('a difference beyond the carry-over is still flagged, expected includes the carry', () => {
        const r = run({ mcbuCollection: 3600 });
        const i = r.issues.find((x) => x.field === 'mcbuCollection' && x.repairable);
        expect(i).toMatchObject({ review: true });
        expect(i.expected).toBe(3485); // rows 445 + opening 3040
    });
    test('first-cycle loan has nothing to carry over', () => {
        const r = analyzeTransaction({ ...base, row: newest, rows: rows3, loan: { ...reloan, loanCycle: 1, mcbuCollection: 3485 }, prevLoan: null });
        expect(r.issues.find((i) => i.field === 'mcbuCollection' && i.repairable)?.expected).toBe(445);
    });
});

describe('MCBU interest', () => {
    const { expectedMcbuInterest } = require('../../src/lib/support-mcbu-interest');
    const cc = (date, mcbu, extra = {}) => ({ _id: date, clientId: 'c1', dateAdded: date, mcbu, mcbuWithdrawal: 0, remarks: '', ...extra });
    test('first row per month with mcbu >= 500 (500 qualifies); rounded total', () => {
        const rows = [cc('2026-01-05', 400), cc('2026-01-12', 500), cc('2026-02-02', 600), cc('2026-02-09', 700)];
        expect(expectedMcbuInterest(rows, 2026, 0.0083).total).toBe(Math.round(500 * 0.0083 + 600 * 0.0083));
    });
    test('only rows after the last offset count', () => {
        const rows = [cc('2026-01-05', 900), cc('2026-02-02', 900, { remarks: { value: 'offset-good' } }), cc('2026-03-02', 800)];
        expect(expectedMcbuInterest(rows, 2026, 0.01)).toMatchObject({ total: 8, offsetDate: '2026-02-02' });
    });
    const withInterest = { ...row, mcbu: 1046, mcbuCol: 75, mcbuInterest: 46 };
    const clientRows = [cc('2026-12-01', 1000)];
    test('interest on an offset row is an error', () => {
        const r = analyzeTransaction({ ...base, row: { ...withInterest, remarks: { value: 'offset-good', label: 'x' } }, rows: [], clientRows });
        expect(r.issues.find((i) => i.field === 'mcbuInterest' && i.severity === 'error')).toBeTruthy();
    });
    test('collection not divisible by 5 and below-minimum are flagged', () => {
        const r = analyzeTransaction({ ...base, row: { ...withInterest, mcbuCol: 79, mcbu: 520, mcbuInterest: 46 }, rows: [], clientRows });
        expect(r.issues.some((i) => i.field === 'mcbuCol')).toBe(true);
        expect(r.issues.some((i) => i.field === 'mcbuInterest' && /below the 500/.test(i.message))).toBe(true);
    });
    test('amount that disagrees with the calculation is flagged for review with the expected value', () => {
        const r = analyzeTransaction({ ...base, row: { ...withInterest, mcbuInterest: 60, mcbu: 1060 }, rows: [], clientRows: [cc('2026-11-25', 1000)], mcbuInterestRate: 0.0083 });
        expect(r.issues.find((i) => i.field === 'mcbuInterest' && i.expected === 8)).toMatchObject({ review: true });
    });

    test('interest already in the stored mcbu of the first row of the month is not counted twice', () => {
        // Calculate ran on mcbu 1000 (rate 0.0083 -> 8) and the page stored 1008 on the row
        const rows = [cc('2026-12-01', 1008, { mcbuInterest: 8 })];
        expect(expectedMcbuInterest(rows, 2026, 0.0083, '2026-12-01').total).toBe(8);
        const r = analyzeTransaction({ ...base, row: { ...row, mcbu: 1008, mcbuCol: 0, mcbuInterest: 8, dateAdded: '2026-12-01' }, rows: [], clientRows: rows, mcbuInterestRate: 0.0083 });
        expect(r.issues.some((i) => i.rule === 'mcbuInterest.amount-differs')).toBe(false);
    });
    test('rows after the interest row are not part of the calculation', () => {
        const rows = [cc('2026-11-03', 1000), cc('2026-12-01', 1008, { mcbuInterest: 8 }), cc('2026-12-08', 1100)];
        expect(expectedMcbuInterest(rows, 2026, 0.0083, '2026-12-01').months.map((m) => m.dateAdded)).toEqual(['2026-11-03', '2026-12-01']); // the interest row itself counts (minus its own interest); 12-08 does not
    });
    test('mcbu must equal previous mcbu + collection + interest', () => {
        const prevRow = { _id: 'p', dateAdded: '2026-11-24', mcbu: 1000, loanBalance: 5200, status: 'active', draft: false };
        const ok = { ...row, mcbu: 1083, mcbuCol: 75, mcbuInterest: 8, loanBalance: 5100 };
        const clean = analyzeTransaction({ ...base, row: ok, prevRow, rows: [ok], clientRows: [cc('2026-11-24', 1000)], mcbuInterestRate: 0.0083 });
        expect(clean.issues.some((i) => i.rule === 'mcbuInterest.mcbu-continuity')).toBe(false);
        const bad = analyzeTransaction({ ...base, row: { ...ok, mcbu: 1075 }, prevRow, rows: [{ ...ok, mcbu: 1075 }], clientRows: [cc('2026-11-24', 1000)], mcbuInterestRate: 0.0083 });
        expect(bad.issues.find((i) => i.rule === 'mcbuInterest.mcbu-continuity')).toMatchObject({ field: 'mcbu', expected: 1083, current: 1075, review: true });
    });
});
