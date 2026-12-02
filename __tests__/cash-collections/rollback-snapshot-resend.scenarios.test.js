/**
 * Does rollback-transaction really return the loan to its state BEFORE the submit?
 * REAL handlers: saveV2 + rollback-transaction + save-mcbu-interest. Fake Hasura: __mocks__/cc-harness.js
 * Tags: [OK] healthy path · [REPRO] demonstrates a defect/hazard
 */
jest.mock('@/lib/graph/graph.util', () => require('../../__mocks__/cc-harness').graphUtilMock());
jest.mock('@/lib/graph/graph.provider', () => require('../../__mocks__/cc-harness').graphProviderMock());
jest.mock('@/logger', () => ({ __esModule: true, default: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/services/api-handler', () => ({ apiHandler: (h) => h.post || h }));
jest.mock('@/lib/notification-service', () => ({
    notifyLoanOffset: jest.fn(), notifySuccessiveDelinquent: jest.fn(), notifyDelinquentAsReloaner: jest.fn(), isNotificationEnabled: jest.fn(),
}));
jest.mock('@/lib/date-utils', () => ({ getSystemDate: () => global.__SYSTEM_DATE__, getNonWorkingReason: () => null }));
jest.mock('@/lib/csf-config-server', () => ({ loadCsfEnabled: async () => true }));
jest.mock('@/lib/support-lock', () => ({ lockMessageForBody: async () => null, groupLockMessage: async () => null }));
jest.mock('@/lib/utils', () => {
    const h = require('../../__mocks__/cc-harness');
    return { generateUUID: () => h.generateUUID(), safeNumber: (v) => (Number.isFinite(Number(v)) ? Number(v) : 0) };
});
jest.mock('@/lib/mcbu-target-utils', () => ({ resolveWeeklyMcbuMinimum: () => 75 }));
jest.mock('@/lib/mcbu-withdrawal-utils', () => ({ getWeeklyMcbuTargetConfig: async () => ({}) }));
jest.mock('node_modules/apollo-boost/lib/index', () => ({ gql: (strings, ...v) => strings.reduce((a, s, i) => a + s + (v[i] ?? ''), '') }), { virtual: true });
jest.mock('@/pages/api/v2/transactions/cash-collections/update-pending-loans', () => ({ savePendingLoans: jest.fn() }));
jest.mock('@/lib/graph.functions', () => {
    const h = require('../../__mocks__/cc-harness');
    const find = (table) => async (where) => h.db[table].filter(r => h.match(r, where)).map(h.clone);
    return {
        findGroups: find('groups'), findBranches: find('branches'), findClients: find('client'),
        findLoans: find('loans'), findCashCollections: find('cashCollections'),
        findUserById: async (id) => ({ _id: id, firstName: 'Test', lastName: 'User', role: { rep: 4 } }),
    };
});

const h = require('../../__mocks__/cc-harness');
const saveV2 = require('@/pages/api/v2/transactions/cash-collections/saveV2').default;
const rollbackH = require('@/pages/api/v2/transactions/cash-collections/rollback-transaction').default;
const interestH = require('@/pages/api/v2/transactions/cash-collections/save-mcbu-interest').default;

const GRP = 'grp-1', BRANCH = 'br-1', LO = 'lo-1', CLIENT = 'cl-1', LOAN = 'loan-1', DAY = '2026-12-01';
const mkRes = () => ({
    code: null, data: null,
    status(c) { this.code = c; return this; }, setHeader() { return this; },
    end(s) { this.data = JSON.parse(s); return this; }, json(b) { this.data = b; return this; },
});
const loan = () => h.db.loans.find(l => l._id === LOAN);
const ccToday = () => h.db.cashCollections.filter(c => String(c.dateAdded).slice(0, 10) === DAY);
const snaps = () => h.db.loans_history.filter(s => s.loan_id === LOAN);
const PRE = { loanBalance: 4000, mcbu: 500, mcbuCollection: 500, mcbuInterest: 0 };

function seed() {
    h.db.branches.push({ _id: BRANCH, name: 'B', areaId: 'a', regionId: 'r', divisionId: 'd' });
    h.db.groups.push({ _id: GRP, name: 'G', loanOfficerId: LO, noOfClients: 3, capacity: 30, status: 'available', availableSlots: [], occurence: 'daily' });
    h.db.client.push({ _id: CLIENT, firstName: 'C', lastName: 'X', groupId: GRP, loId: LO, status: 'active' });
    h.db.loans.push({
        _id: LOAN, clientId: CLIENT, groupId: GRP, status: 'active', startDate: '2026-10-24', slotNo: 1,
        amountRelease: 6000, activeLoan: 500, occurence: 'daily', mispayment: 0, loanCycle: 1, history: { amountRelease: 6000 },
        noOfPayments: 3, loanTerms: 60, ...PRE,
    });
    h.db.cashCollections.push({ _id: 'cc-1', clientId: CLIENT, groupId: GRP, loanId: LOAN, dateAdded: DAY, origin: 'pre-save', status: 'active', loanBalance: 4000 });
}
const row = (o = {}) => ({
    _id: 'cc-1', clientId: CLIENT, groupId: GRP, loanId: LOAN, branchId: BRANCH, loId: LO, slotNo: 1, fullName: 'C X',
    status: 'active', draft: false, occurence: 'daily', loanBalance: 3500, paymentCollection: 500, amountRelease: 6000,
    mcbuCol: 100, mcbu: 600, mcbuWithdrawal: 0, mcbuInterest: 0, remarks: '', history: { loanBalance: 4000 },
    noOfPayments: 4, loanTerms: 60, activeLoan: 500, targetCollection: 500, groupName: 'G', dateAdded: DAY, ...o,
});
const save = async (collection) => { const res = mkRes(); await saveV2({ auth: { sub: 'u-1' }, body: { currentDate: DAY, currentTime: '1:24:35 PM', collection } }, res); return res; };
const rollback = async (rows) => { const res = mkRes(); await rollbackH({ auth: { sub: 'u-1' }, body: rows }, res); return res; };
const interest = async (rows) => { const res = mkRes(); await interestH({ auth: { sub: 'u-1' }, body: { currentDate: DAY, rows } }, res); return res; };
const REV = { _id: 'cc-1', loanId: LOAN, clientId: CLIENT, status: 'active', slotNo: 1 };

beforeEach(() => {
    h.reset();
    global.__SYSTEM_DATE__ = new Date('2026-12-01T02:00:00Z');
    jest.spyOn(global, 'setTimeout').mockImplementation((fn) => { fn(); return 0; });
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('rollback restores the loan to the state before the submit', () => {
    test('[OK] A1 submit once → rollback returns the loan to the pre-submit state', async () => {
        seed();
        await save([row()]);
        expect(loan()).toMatchObject({ mcbu: 600, mcbuCollection: 600, loanBalance: 3500 });
        const res = await rollback([REV]);
        expect(res.data.success).toBe(true);
        expect(ccToday()).toHaveLength(0);
        expect(loan()).toMatchObject(PRE);
        expect(loan().loanBalance).toBe(4000);
    });

    test('[GUARD] A2 the SAME submitted row is re-sent → NO second snapshot and NO double count', async () => {
        seed();
        await save([row()]);
        const afterFirst = { ...loan() };
        await save([row({ mcbuInterest: 4, mcbuInterestFlag: true, mcbu: 604 })]);   // re-send of an already submitted row
        console.info('loan after re-send:', { mcbu: loan().mcbu, mcbuCollection: loan().mcbuCollection, snapshots: snaps().length });
        expect(loan().mcbuCollection).toBe(afterFirst.mcbuCollection);                // 600 stays 600 (was 700)
        expect(loan().mcbu).toBe(604);                                                // absolute fields still follow the row
        expect(snaps()).toHaveLength(1);                                              // but only the pre-submit snapshot exists
    });

    test('[GUARD] A3 …then rollback restores the PRE-submit loan (was: restored the post-submit one, "never goes back")', async () => {
        seed();
        await save([row()]);
        await save([row({ mcbuInterest: 4, mcbuInterestFlag: true, mcbu: 604 })]);
        const res = await rollback([REV]);
        expect(res.data.success).toBe(true);
        console.info('loan after rollback:', { mcbu: loan().mcbu, mcbuCollection: loan().mcbuCollection, loanBalance: loan().loanBalance, snapshotsLeft: snaps().length });
        expect(ccToday()).toHaveLength(0);                                            // the cash collection is gone …
        expect(loan()).toMatchObject(PRE);                                            // … but is the loan back to PRE?
    });

    test('[OK] A4 interest-only endpoint: loan gets only the delta, NO extra snapshot, rollback returns to pre-submit', async () => {
        seed();
        await save([row()]);
        const before = { ...loan() };
        const res = await interest([{ cashCollectionId: 'cc-1', mcbuInterest: 4 }]);
        expect(res.data.success).toBe(true);
        expect(loan().mcbu).toBe(before.mcbu + 4);
        expect(loan().mcbuCollection).toBe(before.mcbuCollection);                    // not re-added
        expect(snaps()).toHaveLength(1);
        await rollback([REV]);
        expect(loan()).toMatchObject(PRE);
        expect(loan().loanBalance).toBe(4000);
    });

    test('[OK] A5 interest-only twice → second call rejected with a message (200 + success:false, never 401/403/409)', async () => {
        seed();
        await save([row()]);
        await interest([{ cashCollectionId: 'cc-1', mcbuInterest: 4 }]);
        const res = await interest([{ cashCollectionId: 'cc-1', mcbuInterest: 4 }]);
        expect(res.code).toBe(200);                                                   // 409 would make the page log the user out
        expect(res.data.success).toBe(false);
        expect(res.data.cashCollectionId).toBe('cc-1');
        expect(loan().mcbu).toBe(604);
    });
});

describe('draft rows: no snapshot, revert only removes the row', () => {
    test('[OK] A6 Save Draft writes NO snapshot and leaves the loan untouched; reverting the draft removes the row only', async () => {
        seed();
        await save([row({ draft: true })]);
        expect(snaps()).toHaveLength(0);
        expect(loan()).toMatchObject(PRE);
        const res = await rollback([REV]);
        expect(res.data.success).toBe(true);
        expect(ccToday()).toHaveLength(0);
        expect(loan()).toMatchObject(PRE);
    });

    test('[OK] A7 draft first, then submit → exactly ONE snapshot (pre-submit) and revert returns to pre-submit', async () => {
        seed();
        await save([row({ draft: true })]);
        await save([row()]);
        expect(snaps()).toHaveLength(1);
        const res = await rollback([REV]);
        expect(res.data.success).toBe(true);
        expect(loan()).toMatchObject(PRE);
        expect(loan().loanBalance).toBe(4000);
    });

    test('[GUARD] A8 today\'s DRAFT row after an earlier-day submit: revert must NOT restore the earlier snapshot', async () => {
        seed();
        await save([row()]);                                                          // earlier submit: snapshot = PRE, loan = post-submit
        const postSubmit = { ...loan() };
        h.db.cashCollections.find(c => c._id === 'cc-1').dateAdded = '2026-11-30';    // pretend that submit happened yesterday
        h.db.cashCollections.push({ _id: 'cc-2', clientId: CLIENT, groupId: GRP, loanId: LOAN, dateAdded: DAY, draft: true, status: 'active', loanBalance: 3500 });
        const res = await rollback([{ ...REV, _id: 'cc-2' }]);
        expect(res.data.success).toBe(true);
        expect(h.db.cashCollections.find(c => c._id === 'cc-2')).toBeUndefined();     // the draft row is gone
        expect(h.db.cashCollections.find(c => c._id === 'cc-1')).toBeDefined();       // yesterday's row is untouched
        expect(loan().mcbu).toBe(postSubmit.mcbu);                                    // loan NOT rolled back to the older pre-submit state
        expect(loan().loanBalance).toBe(postSubmit.loanBalance);
        expect(snaps()).toHaveLength(1);                                              // the old snapshot is not consumed
    });
});

describe('re-sent submitted rows only add the difference', () => {
    test('[GUARD] A9 edited re-send: mcbuCollection / csf accumulate only the change, never the whole row again', async () => {
        seed();
        h.db.loans.find(l => l._id === LOAN).csfCollection = 0;
        await save([row({ csfCollection: 20 })]);
        expect(loan()).toMatchObject({ mcbuCollection: 600, csfCollection: 20 });
        await save([row({ csfCollection: 20 })]);                                     // identical re-send
        expect(loan()).toMatchObject({ mcbuCollection: 600, csfCollection: 20 });
        await save([row({ mcbuCol: 150, mcbu: 650, csfCollection: 30 })]);            // edited re-send: +50 mcbu, +10 csf
        expect(loan()).toMatchObject({ mcbuCollection: 650, csfCollection: 30, mcbu: 650 });
    });

    test('[OK] A10 first finalizing save of a draft/pre-save row still adds the full amount', async () => {
        seed();
        await save([row({ draft: true })]);
        expect(loan().mcbuCollection).toBe(500);                                      // draft: loan untouched
        await save([row()]);
        expect(loan().mcbuCollection).toBe(600);
    });
});

describe('interest on a release (tomorrow) row', () => {
    test('[OK] A11 pre-save release row (draft null) accepts interest: new loan mcbu + cc, interest stamped on the closed previous loan', async () => {
        seed();
        h.db.loans.find(l => l._id === LOAN).status = 'closed';
        h.db.loans.push({ _id: 'loan-new', clientId: CLIENT, groupId: GRP, status: 'active', loanCycle: 2, mcbu: 1930, mcbuInterest: 0, occurence: 'weekly' });
        const cc = h.db.cashCollections.find(c => c._id === 'cc-1');
        Object.assign(cc, { status: 'tomorrow', loanId: 'loan-new', prevLoanId: LOAN, mcbu: 1930, draft: null, origin: 'pre-save' });
        const res = await interest([{ cashCollectionId: 'cc-1', mcbuInterest: 20 }]);
        expect(res.data.success).toBe(true);
        expect(h.db.loans.find(l => l._id === 'loan-new').mcbu).toBe(1950);
        expect(h.db.loans.find(l => l._id === LOAN).mcbuInterest).toBe(20);
        expect(h.db.cashCollections.find(c => c._id === 'cc-1')).toMatchObject({ mcbu: 1950, mcbuInterest: 20 });
    });

    test('[GUARD] A12 an ordinary pre-save row (not a release row) is still refused', async () => {
        seed();
        const res = await interest([{ cashCollectionId: 'cc-1', mcbuInterest: 20 }]);
        expect(res.data.success).toBe(false);
        expect(loan().mcbu).toBe(500);
    });
});
