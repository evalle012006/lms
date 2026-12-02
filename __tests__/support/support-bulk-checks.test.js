import { evalLoanNames, evalLoanIds, evalClientIds, evalRowIds, evalMcbuInterest, isAllowedFix, BULK_CHECKS } from '../../src/lib/support-bulk-checks';

const g1 = { _id: 'g1', branchId: 'b1', loanOfficerId: 'lo1' };
const groupsById = { g1 };

test('loan name: only real differences (case / spacing ignored), expected is the client name and is fixable', () => {
    const loans = [{ _id: 'l1', clientId: 'c1', fullName: 'AGBON, MARQUEZ, LEOGENE' }, { _id: 'l2', clientId: 'c2', fullName: 'Ana  Cruz' }];
    const clientsById = { c1: { _id: 'c1', fullName: 'MARQUEZ, LEOGENE AGBON' }, c2: { _id: 'c2', fullName: 'ana cruz' } };
    const r = evalLoanNames({ loans, clientsById });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ entity: 'loans', id: 'l1', field: 'fullName', expected: 'MARQUEZ, LEOGENE AGBON', fixable: true, key: 'loans:l1:fullName' });
});

test('loan ids: branch and LO from the group are fixable; a missing group is reported but not fixable', () => {
    const r = evalLoanIds({ loans: [{ _id: 'l1', groupId: 'g1', branchId: 'x', loId: 'y' }, { _id: 'l2', groupId: 'gone' }], groupsById });
    expect(r.filter((f) => f.id === 'l1').map((f) => [f.field, f.expected, f.fixable])).toEqual([['branchId', 'b1', true], ['loId', 'lo1', true]]);
    expect(r.find((f) => f.id === 'l2')).toMatchObject({ field: 'groupId', fixable: false, expected: null });
});

test('client ids follow the group of the open loan', () => {
    const r = evalClientIds({ clients: [{ _id: 'c1', groupId: 'g9', branchId: 'b1', loId: 'lo1' }], openLoanByClient: { c1: { _id: 'l1', groupId: 'g1' } }, groupsById });
    expect(r.map((f) => [f.field, f.expected])).toEqual([['groupId', 'g1']]);
});

test('row ids follow the loan\'s group; rows of a loan with no group are skipped', () => {
    const rows = [{ _id: 'r1', loanId: 'l1', groupId: 'g1', branchId: 'b1', loId: 'lo9', dateAdded: '2026-12-01' }, { _id: 'r2', loanId: 'l2', groupId: 'x' }];
    const r = evalRowIds({ rows, loansById: { l1: { _id: 'l1', groupId: 'g1' }, l2: { _id: 'l2', groupId: 'gone' } }, groupsById });
    expect(r.map((f) => [f.id, f.field, f.expected])).toEqual([['r1', 'loId', 'lo1']]);
});

test('mcbu interest amount findings are list-only and use the same rules as Analyze', () => {
    const row = { _id: 'r1', loanId: 'l1', clientId: 'c1', dateAdded: '2026-12-01', draft: false, status: 'active', mcbu: 1008, mcbuCol: 0, mcbuInterest: 8, remarks: { value: 'offset-good' } };
    const r = evalMcbuInterest({ rows: [row], clientRowsByClient: { c1: [row] }, loansById: { l1: { _id: 'l1', fullName: 'A', groupName: 'G' } } });
    expect(r.some((f) => f.rule === 'mcbuInterest.on-offset' && f.severity === 'error')).toBe(true);
    expect(r.filter((f) => f.rule === 'mcbuInterest.on-offset').every((f) => f.fixable === false)).toBe(true);
});

test('server allow-list: only the single-field checks and their own fields can be applied', () => {
    expect(isAllowedFix('loan-name', 'loans', 'fullName')).toBe(true);
    expect(isAllowedFix('loan-name', 'loans', 'loanBalance')).toBe(false);
    expect(isAllowedFix('loan-ids', 'loans', 'groupId')).toBe(false);
    expect(isAllowedFix('row-ids', 'cashCollections', 'loId')).toBe(true);
    expect(isAllowedFix('mcbu-interest', 'cashCollections', 'mcbuInterest')).toBe(false);
    expect(isAllowedFix('nope', 'loans', 'fullName')).toBe(false);
    expect(BULK_CHECKS['mcbu-interest'].fixable).toBe(true);
    expect(isAllowedFix('mcbu-interest', 'cashCollections', 'mcbu')).toBe(true);
    expect(isAllowedFix('mcbu-interest', 'loans', 'mcbuInterest')).toBe(true);
});

describe('mcbu-interest fixability', () => {
    const loan = { _id: 'L1', clientId: 'C1', fullName: 'Ann', groupId: 'G1', groupName: 'NEON', mcbu: 914 };
    const mk = (id, date, mcbu, extra = {}) => ({ _id: id, loanId: 'L1', clientId: 'C1', dateAdded: date, status: 'active', draft: false, mcbu, mcbuCol: 50, mcbuInterest: 0, mcbuWithdrawal: 0, mcbuReturnAmt: 0, ...extra });
    it('continuity is fixable (with loan MCBU) only on the newest saved row', () => {
        const prev = mk('r0', '2026-11-27', 842);
        const row = mk('r1', '2026-12-01', 914, { mcbuInterest: 11 });
        const run = (rows) => evalMcbuInterest({ rows: [rows[1]], clientRowsByClient: { C1: rows }, loansById: { L1: loan }, rate: 0.0083 }).filter((f) => f.rule === 'mcbuInterest.mcbu-continuity');
        const [f] = run([prev, row]);
        expect(f).toBeDefined();
        { expect(f.fixable).toBe(true); expect(f.rowId).toBe('r1'); expect(f.who).toBe('Ann'); expect(f.also?.[0]).toMatchObject({ entity: 'loans', field: 'mcbu' }); }
        const [g] = run([prev, row, mk('r2', '2026-12-02', 950)]);
        expect(g).toBeDefined();
        { expect(g.fixable).toBe(false); expect(g.notFixableWhy).toBeTruthy(); }
    });
});
