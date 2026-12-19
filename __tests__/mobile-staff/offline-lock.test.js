// LO-day offline lock (lib/offline-lock.js, api/v2/offline-lock, lib/support-lock.js hook).
const mockGraph = { query: jest.fn(), mutation: jest.fn() };
jest.mock('@/lib/graph/graph.provider', () => ({ GraphProvider: jest.fn().mockImplementation(() => mockGraph) }));
jest.mock('@/lib/graph/graph.util', () => ({
    createGraphType: (name) => (alias) => ({ name, alias }),
    queryQl: (type, opts) => ({ op: 'query', type, opts }),
    insertQl: (type, opts) => ({ op: 'insert', type, opts }),
    updateQl: (type, opts) => ({ op: 'update', type, opts }),
    deleteQl: (type, opts) => ({ op: 'delete', type, opts }),
}));
jest.mock('@/services/api-handler', () => ({
    apiHandler: (h) => (req, res) => h[req.method.toLowerCase()](req, res),
}));
const mockUsers = {};
jest.mock('@/lib/graph.functions', () => ({
    findUserById: jest.fn(async (id) => mockUsers[id] ?? null),
    findBranches: jest.fn(async () => [mockBranch.current]),
}));
const mockBranch = { current: { _id: 'b1' } };
jest.mock('@/lib/date-utils', () => ({ getCurrentDate: () => '2026-12-14' }));
jest.mock('@/lib/audit', () => ({ logAudit: jest.fn(async () => undefined) }));
jest.mock('@/lib/api/access-scope', () => ({
    getBranchScope: async (u) => (u.role?.rep === 1 ? { all: true } : { all: false, branchIds: new Set([u.designatedBranchId]) }),
    branchInScope: (s, b) => s.all === true || s.branchIds.has(b),
}));
jest.mock('@/lib/support-lock-plan', () => ({ groupIdsFromRecord: () => [], planEditLocks: () => [] }));

const { offlineLockMessageForGroups, activeLocksExcept } = require('@/lib/offline-lock');
const { groupLockMessage, lockMessageForBody } = require('@/lib/support-lock');
const handler = require('@/pages/api/v2/offline-lock/index').default;
const { logAudit } = require('@/lib/audit');

const res = () => ({ statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const LO = { _id: 'lo1', role: { rep: 4, shortCode: 'loan_officer' }, designatedBranchId: 'b1', firstName: 'Ana', lastName: 'Cruz' };
const LO2 = { _id: 'lo2', role: { rep: 4, shortCode: 'loan_officer' }, designatedBranchId: 'b1' };
const BM = { _id: 'bm1', role: { rep: 3, shortCode: 'branch_manager' }, designatedBranchId: 'b1' };
const BM_OTHER = { _id: 'bm2', role: { rep: 3, shortCode: 'branch_manager' }, designatedBranchId: 'b9' };
const CASHIER = { _id: 'cash1', role: { rep: 3, shortCode: 'cashier' }, designatedBranchId: 'b1' };
const FINANCE = { _id: 'fin1', role: { rep: 5, shortCode: 'finance' }, designatedBranchId: 'b1' };
const AREA = { _id: 'am1', role: { rep: 2, shortCode: 'area_admin' }, designatedBranchId: 'b1' };
Object.assign(mockUsers, { lo1: LO, lo2: LO2, bm1: BM, bm2: BM_OTHER, cash1: CASHIER, fin1: FINANCE, am1: AREA });

const LOCK = { _id: 'L1', lo_id: 'lo1', branch_id: 'b1', unsent_count: 0 };

// Route graph reads by alias.
function graphRows(map) {
    mockGraph.query.mockImplementation(async (q) => {
        const alias = q.type.alias;
        const v = typeof map[alias] === 'function' ? map[alias](q) : map[alias];
        return { data: { [alias]: v ?? [] } };
    });
}

beforeEach(() => {
    mockGraph.query.mockReset();
    mockGraph.mutation.mockReset();
    mockGraph.mutation.mockResolvedValue({ data: {} });
    logAudit.mockClear();
    mockBranch.current = { _id: 'b1' };
});

describe('offlineLockMessageForGroups', () => {
    it('blocks another user on a group of the offline LO', async () => {
        graphRows({ ol: [LOCK], g: [{ _id: 'g1', loanOfficerId: 'lo1' }] });
        expect(await offlineLockMessageForGroups(['g1'], 'bm1')).toMatch(/working offline/);
    });
    it('does not block the LO who holds the lock (excluded from the query)', async () => {
        graphRows({ ol: (q) => (q.opts.where.lo_id?._neq === 'lo1' ? [] : [LOCK]) });
        expect(await offlineLockMessageForGroups(['g1'], 'lo1')).toBeNull();
    });
    it('does not block groups of other LOs', async () => {
        graphRows({ ol: [LOCK], g: [{ _id: 'g2', loanOfficerId: 'lo2' }] });
        expect(await offlineLockMessageForGroups(['g2'], 'bm1')).toBeNull();
    });
    it('no groups means no query and no block', async () => {
        expect(await offlineLockMessageForGroups([], 'bm1')).toBeNull();
        expect(mockGraph.query).not.toHaveBeenCalled();
    });
    it('a caller with no user id (client app group leader) is still checked against every lock', async () => {
        graphRows({ ol: (q) => { expect(q.opts.where.lo_id).toBeUndefined(); return [LOCK]; } });
        expect(await activeLocksExcept(null)).toHaveLength(1);
    });
});

describe('support-lock hooks (every save endpoint calls these)', () => {
    it('groupLockMessage returns the offline message when only an offline lock applies', async () => {
        graphRows({ lock: [], ol: [LOCK], g: [{ _id: 'g1', loanOfficerId: 'lo1' }] });
        expect(await groupLockMessage('g1', 'bm1')).toMatch(/working offline/);
    });
    it('lockMessageForBody finds the group through the body and blocks', async () => {
        graphRows({ locks: [], ol: [LOCK], g: [{ _id: 'g1', loanOfficerId: 'lo1' }] });
        expect(await lockMessageForBody({ collection: [{ groupId: 'g1' }] }, 'bm1')).toMatch(/working offline/);
    });
    it('lockMessageForBody passes when there are no locks at all', async () => {
        graphRows({ locks: [], ol: [] });
        expect(await lockMessageForBody({ groupId: 'g1' }, 'bm1')).toBeNull();
    });
    it('NEGATIVE: the offline check fails CLOSED on a database error', async () => {
        mockGraph.query.mockRejectedValue(new Error('hasura down'));
        expect(await groupLockMessage('g1', 'bm1')).toMatch(/Could not check/);
        expect(await lockMessageForBody({ groupId: 'g1' }, 'bm1')).toMatch(/Could not check/);
    });
    it('the support lock still fails open: only its query failing lets the save through', async () => {
        mockGraph.query.mockImplementation(async (q) => {
            if (q.type.alias === 'lock' || q.type.alias === 'locks') throw new Error('support table down');
            return { data: { [q.type.alias]: [] } };
        });
        expect(await groupLockMessage('g1', 'bm1')).toBeNull();
        expect(await lockMessageForBody({ groupId: 'g1' }, 'bm1')).toBeNull();
    });
    it('multi-day: a lock past its expiry stays active while the phone reported unsent entries', async () => {
        graphRows({ ol: (q) => { expect(q.opts.where._or).toEqual([{ expires_at: { _gt: expect.any(String) } }, { unsent_count: { _gt: 0 } }]); return []; } });
        await activeLocksExcept('bm1');
    });
});

describe('POST /v2/offline-lock', () => {
    const call = async (user, body, method = 'POST', query = {}) => {
        const r = res();
        await handler({ method, auth: { sub: user._id }, body, query, headers: {} }, r);
        return r.body;
    };

    it('start: an LO gets a lock that ends with the business day', async () => {
        graphRows({ ol: [] });
        const out = await call(LO, { action: 'start', deviceName: 'Phone' });
        expect(out.success).toBe(true);
        expect(out.lock.lo_id).toBe('lo1');
        expect(out.lock.business_date).toBe('2026-12-14');
        expect(out.calamity).toBe(false);
        expect(mockGraph.mutation.mock.calls[0][0].op).toBe('insert');
    });
    it('start: with the branch offline flag on, the lock lasts until the flag expires', async () => {
        const until = new Date(Date.now() + 3 * 86400000).toISOString();
        mockBranch.current = { _id: 'b1', skipClientFaceVerify: true, skipClientFaceVerifyUntil: until };
        graphRows({ ol: [] });
        const out = await call(LO, { action: 'start' });
        expect(out.calamity).toBe(true);
        expect(new Date(out.lock.expires_at).toISOString()).toBe(until);
    });
    it('start: a second start returns the existing lock (no duplicate)', async () => {
        graphRows({ ol: [LOCK] });
        const out = await call(LO, { action: 'start' });
        expect(out.replayed).toBe(true);
        expect(mockGraph.mutation).not.toHaveBeenCalled();
    });
    it('end: refused while the phone reports unsent entries', async () => {
        graphRows({ ol: [LOCK] });
        const out = await call(LO, { action: 'end', unsentCount: 2 });
        expect(out.success).toBe(false);
        expect(mockGraph.mutation).not.toHaveBeenCalled();
    });
    it('end: releases the lock when nothing is unsent', async () => {
        graphRows({ ol: [LOCK] });
        const out = await call(LO, { action: 'end', unsentCount: 0 });
        expect(out.success).toBe(true);
        expect(mockGraph.mutation.mock.calls[0][0].opts.set.released_by).toBe('lo1');
    });
    it('release: refused for an LO', async () => {
        const out = await call(LO2, { action: 'release', loId: 'lo1', reason: 'lost phone' });
        expect(out.success).toBe(false);
    });
    it('release: needs a reason', async () => {
        const out = await call(BM, { action: 'release', loId: 'lo1', reason: 'x' });
        expect(out.success).toBe(false);
    });
    it('release: a BM of another branch is refused', async () => {
        graphRows({ ol: [LOCK] });
        const out = await call(BM_OTHER, { action: 'release', loId: 'lo1', reason: 'lost phone' });
        expect(out.success).toBe(false);
        expect(mockGraph.mutation).not.toHaveBeenCalled();
    });
    it('release: the BM releases it and it is audited', async () => {
        graphRows({ ol: [LOCK] });
        const out = await call(BM, { action: 'release', loId: 'lo1', reason: 'lost phone' });
        expect(out.success).toBe(true);
        expect(logAudit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'OFFLINE_LOCK_RELEASED' }));
    });
    it('report: stores the unsent count', async () => {
        graphRows({ ol: [LOCK] });
        await call(LO, { action: 'report', unsentCount: '3' });
        expect(mockGraph.mutation.mock.calls[0][0].opts.set.unsent_count).toBe(3);
    });
    it('unknown action is refused', async () => {
        expect((await call(LO, { action: 'nope' })).success).toBe(false);
    });
    it('GET: a BM may not list another branch', async () => {
        const out = await call(BM, undefined, 'GET', { branchId: 'b9' });
        expect(out.success).toBe(false);
    });
    it('start: a branch manager and a supervisor can turn it on too', async () => {
        for (const who of [BM, AREA]) {
            mockGraph.mutation.mockClear();
            graphRows({ ol: [] });
            expect((await call(who, { action: 'start' })).success).toBe(true);
        }
    });
    it('NEGATIVE: cashier and finance cannot use offline mode at all', async () => {
        for (const who of [CASHIER, FINANCE]) {
            graphRows({ ol: [LOCK] });
            expect((await call(who, { action: 'start' })).success).toBe(false);
            expect((await call(who, { action: 'release', loId: 'lo1', reason: 'phone is lost' })).success).toBe(false);
            expect((await call(who, undefined, 'GET', { branchId: 'b1' })).success).toBe(false);
        }
        expect(mockGraph.mutation).not.toHaveBeenCalled();
    });
    it('NEGATIVE: a loan officer cannot release a lock', async () => {
        graphRows({ ol: [LOCK] });
        expect((await call(LO2, { action: 'release', loId: 'lo1', reason: 'phone is lost' })).success).toBe(false);
        expect(mockGraph.mutation).not.toHaveBeenCalled();
    });
});
