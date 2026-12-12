const mockQuery = jest.fn();
const mockMutation = jest.fn();
jest.mock('@/lib/graph/graph.provider', () => ({
    GraphProvider: jest.fn().mockImplementation(() => ({
        query: (...a) => mockQuery(...a),
        mutation: (...a) => mockMutation(...a),
    })),
}));
jest.mock('@/lib/graph/graph.util', () => ({
    createGraphType: () => () => ({}),
    queryQl: () => ({}),
    insertQl: (t, d) => ({ op: 'insert', d }),
    updateQl: (t, d) => ({ op: 'update', d }),
    deleteQl: () => ({ op: 'delete' }),
}));

import { withRequestReceipt } from '@/services/request-receipt-service';
import { getClientInfo } from '@/lib/client-info';

function mockRes() {
    const res = {};
    res.status = jest.fn((c) => { res.statusCode = c; return res; });
    res.json = jest.fn((b) => { res.body = b; return res; });
    res.send = jest.fn((b) => { res.body = b; return res; });
    return res;
}
const appReq = (id = 'req-1') => ({ auth: { sub: 'u1' }, headers: { 'x-client-app': 'aclmsapp', 'x-request-id': id } });
const none = { data: { request_receipts: [] } };

describe('withRequestReceipt', () => {
    beforeEach(() => { mockQuery.mockReset(); mockMutation.mockReset(); mockMutation.mockResolvedValue({}); });

    test('web requests (no header) pass straight through', async () => {
        const handler = jest.fn(async (req, res) => res.status(200).json({ success: true }));
        const res = mockRes();
        await withRequestReceipt('x', handler)({ auth: { sub: 'u1' }, headers: {} }, res);
        expect(handler).toHaveBeenCalled();
        expect(mockQuery).not.toHaveBeenCalled();
    });

    test('first request runs and its answer is kept', async () => {
        mockQuery.mockResolvedValueOnce(none);
        const handler = jest.fn(async (req, res) => res.status(200).json({ success: true, transactionId: 't1' }));
        const res = mockRes();
        await withRequestReceipt('x', handler)(appReq(), res);
        expect(handler).toHaveBeenCalledTimes(1);
        expect(res.body).toEqual({ success: true, transactionId: 't1' });
        const ops = mockMutation.mock.calls.map(c => c[0].op);
        expect(ops).toEqual(['insert', 'update']);
        expect(mockMutation.mock.calls[1][0].d.set.status).toBe('done');
    });

    test('a resend gets the first answer back and does not run again', async () => {
        mockQuery.mockResolvedValueOnce({ data: { request_receipts: [{ status: 'done', http_status: 200, response: { success: true, transactionId: 't1' } }] } });
        const handler = jest.fn();
        const res = mockRes();
        await withRequestReceipt('x', handler)(appReq(), res);
        expect(handler).not.toHaveBeenCalled();
        expect(res.body).toEqual({ success: true, transactionId: 't1', replayed: true });
    });

    test('a resend while the first is still running is refused', async () => {
        mockQuery.mockResolvedValueOnce({ data: { request_receipts: [{ status: 'processing', created_at: new Date().toISOString() }] } });
        const handler = jest.fn();
        const res = mockRes();
        await withRequestReceipt('x', handler)(appReq(), res);
        expect(handler).not.toHaveBeenCalled();
        expect(res.statusCode).toBe(409);
        expect(res.body.errorCode).toBe('REQUEST_IN_PROGRESS');
    });

    test('a refused save drops the receipt so it can be fixed and resent', async () => {
        mockQuery.mockResolvedValueOnce(none);
        const handler = jest.fn(async (req, res) => res.status(409).json({ success: false, error: true }));
        const res = mockRes();
        await withRequestReceipt('x', handler)(appReq(), res);
        expect(mockMutation.mock.calls.map(c => c[0].op)).toEqual(['insert', 'delete']);
    });
});

describe('getClientInfo', () => {
    test('null for the web', () => expect(getClientInfo({ headers: {} })).toBeNull());
    test('reads the app headers', () => {
        expect(getClientInfo({ headers: { 'x-client-app': 'aclmsapp', 'x-client-version': '0.1.0', 'x-device-name': 'Pixel', 'x-request-id': 'r' } }))
            .toEqual({ app: 'aclmsapp', version: '0.1.0', device: 'Pixel', requestId: 'r' });
    });

    test('an answer sent with res.send is kept (loans/save)', async () => {
        mockQuery.mockReset(); mockMutation.mockReset(); mockMutation.mockResolvedValue({});
        mockQuery.mockResolvedValueOnce(none);
        const handler = jest.fn(async (req, res) => res.send({ success: true, loan: { _id: 'l1' } }));
        await withRequestReceipt('loans/save', handler)(appReq(), mockRes());
        expect(mockMutation.mock.calls[1][0].d.set.response).toEqual({ success: true, loan: { _id: 'l1' } });
    });

    test('a refusal sent with res.send is not kept', async () => {
        mockQuery.mockReset(); mockMutation.mockReset(); mockMutation.mockResolvedValue({});
        mockQuery.mockResolvedValueOnce(none);
        const handler = jest.fn(async (req, res) => res.send({ error: true, message: 'locked' }));
        await withRequestReceipt('loans/save', handler)(appReq(), mockRes());
        expect(mockMutation.mock.calls.map(c => c[0].op)).toEqual(['insert', 'delete']);
    });
});

describe('withRequestReceipt with a custom key (public offline LAF sync)', () => {
    beforeEach(() => { mockQuery.mockReset(); mockMutation.mockReset(); mockMutation.mockResolvedValue({}); });
    const key = (req) => (req.body?.offlineId && req.body?.qrToken ? { requestId: req.body.offlineId, userId: `laf-offline:${req.body.qrToken}` } : null);

    test('no signed-in user, but an offlineId: a resend gets the first answer back', async () => {
        mockQuery.mockResolvedValueOnce({ data: { request_receipts: [{ status: 'done', http_status: 200, response: { success: true, ciReferenceCode: 'CI-1' } }] } });
        const handler = jest.fn();
        const res = mockRes();
        await withRequestReceipt('laf/sync', handler, { key })({ headers: {}, body: { offlineId: 'o1', qrToken: 'q1' } }, res);
        expect(handler).not.toHaveBeenCalled();
        expect(res.body).toEqual({ success: true, ciReferenceCode: 'CI-1', replayed: true });
    });

    test('no offlineId: passes straight through (old web queue entries)', async () => {
        const handler = jest.fn(async (req, res) => res.status(200).json({ success: true }));
        await withRequestReceipt('laf/sync', handler, { key })({ headers: {}, body: { qrToken: 'q1' } }, mockRes());
        expect(handler).toHaveBeenCalled();
        expect(mockQuery).not.toHaveBeenCalled();
    });

    test('a refused sync (e.g. QR expired) is not kept, so a fixed resend runs again', async () => {
        mockQuery.mockResolvedValueOnce(none);
        const handler = jest.fn(async (req, res) => res.status(200).json({ success: false, message: 'QR code expired.' }));
        await withRequestReceipt('laf/sync', handler, { key })({ headers: {}, body: { offlineId: 'o1', qrToken: 'q1' } }, mockRes());
        expect(mockMutation.mock.calls.map((c) => c[0].op)).toEqual(['insert', 'delete']);
    });
});
