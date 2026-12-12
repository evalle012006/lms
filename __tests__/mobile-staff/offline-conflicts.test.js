// Refused offline saves (api/v2/offline-conflicts).
const mockGraph = { query: jest.fn(), mutation: jest.fn() };
jest.mock('@/lib/graph/graph.provider', () => ({ GraphProvider: jest.fn().mockImplementation(() => mockGraph) }));
jest.mock('@/lib/graph/graph.util', () => ({
    createGraphType: (name) => (alias) => ({ name, alias }),
    queryQl: (type, opts) => ({ op: 'query', type, opts }),
    insertQl: (type, opts) => ({ op: 'insert', type, opts }),
    updateQl: (type, opts) => ({ op: 'update', type, opts }),
}));
jest.mock('@/services/api-handler', () => ({ apiHandler: (h) => (req, res) => h[req.method.toLowerCase()](req, res) }));
const mockUsers = {
    lo1: { _id: 'lo1', role: { rep: 4 }, designatedBranchId: 'b1' },
    bm1: { _id: 'bm1', role: { rep: 3 }, designatedBranchId: 'b1' },
    bm2: { _id: 'bm2', role: { rep: 3 }, designatedBranchId: 'b9' },
};
jest.mock('@/lib/graph.functions', () => ({ findUserById: jest.fn(async (id) => mockUsers[id] ?? null) }));
jest.mock('@/lib/audit', () => ({ logAudit: jest.fn(async () => undefined) }));

const handler = require('@/pages/api/v2/offline-conflicts/index').default;
const res = () => ({ status() { return this; }, json(b) { this.body = b; return this; } });
const call = async (sub, body, method = 'POST', query = {}) => { const r = res(); await handler({ method, auth: { sub }, body, query }, r); return r.body; };

beforeEach(() => { mockGraph.query.mockReset(); mockGraph.mutation.mockReset(); mockGraph.mutation.mockResolvedValue({}); });

describe('report', () => {
    it('stores items for the caller, photos stripped, idempotent per request id', async () => {
        const out = await call('lo1', { action: 'report', items: [{ requestId: 'r1', kind: 'laf', endpoint: '/v2/laf/sync', payload: { firstName: 'A', lafPhotoBase64: 'AAAA', nested: { idPhotoBase64: 'BBBB' } }, message: 'QR expired' }] });
        expect(out).toEqual({ success: true, saved: 1 });
        const m = mockGraph.mutation.mock.calls[0][0];
        expect(m.opts.on_conflict.update_columns).toEqual([]);
        const row = m.opts.objects[0];
        expect(row.lo_id).toBe('lo1');
        expect(row.branch_id).toBe('b1');
        expect(row.payload.lafPhotoBase64).toBe('[photo]');
        expect(row.payload.nested.idPhotoBase64).toBe('[photo]');
    });
    it('items without request id or endpoint are skipped', async () => {
        await call('lo1', { action: 'report', items: [{ kind: 'x' }, { requestId: 'r2', endpoint: '/e' }] });
        expect(mockGraph.mutation.mock.calls[0][0].opts.objects).toHaveLength(1);
    });
    it('nothing to report is fine', async () => {
        expect(await call('lo1', { action: 'report', items: [] })).toEqual({ success: true, saved: 0 });
        expect(mockGraph.mutation).not.toHaveBeenCalled();
    });
});

describe('resolve', () => {
    const row = { request_id: 'r1', branch_id: 'b1', kind: 'collection', lo_id: 'lo1' };
    it('refused for an LO', async () => {
        expect((await call('lo1', { action: 'resolve', requestId: 'r1', resolution: 'discarded' })).success).toBe(false);
    });
    it('refused for an unknown resolution', async () => {
        expect((await call('bm1', { action: 'resolve', requestId: 'r1', resolution: 'merge' })).success).toBe(false);
    });
    it('refused for a BM of another branch', async () => {
        mockGraph.query.mockResolvedValue({ data: { c: [row] } });
        expect((await call('bm2', { action: 'resolve', requestId: 'r1', resolution: 'discarded' })).success).toBe(false);
        expect(mockGraph.mutation).not.toHaveBeenCalled();
    });
    it('the BM resolves it once; a second resolve is a no-op', async () => {
        mockGraph.query.mockResolvedValueOnce({ data: { c: [row] } });
        expect((await call('bm1', { action: 'resolve', requestId: 'r1', resolution: 're-entered' })).success).toBe(true);
        expect(mockGraph.mutation.mock.calls[0][0].opts.set.resolution).toBe('re-entered');
        mockGraph.query.mockResolvedValueOnce({ data: { c: [{ ...row, resolved_at: 'x' }] } });
        expect((await call('bm1', { action: 'resolve', requestId: 'r1', resolution: 'discarded' })).replayed).toBe(true);
        expect(mockGraph.mutation).toHaveBeenCalledTimes(1);
    });
});

describe('list', () => {
    it('an LO only ever sees their own', async () => {
        mockGraph.query.mockResolvedValue({ data: { c: [] } });
        await call('lo1', undefined, 'GET', { branchId: 'b1' });
        expect(mockGraph.query.mock.calls[0][0].opts.where.lo_id).toEqual({ _eq: 'lo1' });
    });
    it('resolvedFor=me returns no payloads', async () => {
        mockGraph.query.mockResolvedValue({ data: { c: [{ request_id: 'r1', payload: { a: 1 } }] } });
        const out = await call('lo1', undefined, 'GET', { resolvedFor: 'me' });
        expect(out.conflicts[0].payload).toBeUndefined();
    });
});
