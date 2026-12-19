const mockQuery = jest.fn();
jest.mock('@/services/staff-refresh-token-service', () => ({
    STAFF_REFRESH_TOKEN_TYPE: {},
    hashToken: (t) => `h:${t}`,
    issueStaffRefreshToken: jest.fn(async () => 'new-refresh'),
    signStaffAccessToken: (id) => `jwt:${id}`,
    staffRefreshTokenGraph: { query: (...a) => mockQuery(...a) },
}));
jest.mock('@/lib/graph/graph.util', () => ({ createGraphType: () => () => ({}), queryQl: () => ({}) }));

import handler from '@/pages/api/mobile/staff/auth/refresh';

function mockRes() {
    const res = {};
    res.status = jest.fn((c) => { res.statusCode = c; return res; });
    res.json = jest.fn((b) => { res.body = b; return res; });
    return res;
}
const future = new Date(Date.now() + 86400000).toISOString();
const tokenRow = (extra = {}) => ({ data: { staff_refresh_tokens: [{ _id: 't1', user_id: 'u1', expires_at: future, revoked_at: null, ...extra }] } });
const userRow = (extra = {}) => ({ data: { users: [{ _id: 'u1', status: 'active', lockedUntil: null, ...extra }] } });

describe('POST /api/mobile/staff/auth/refresh', () => {
    beforeEach(() => mockQuery.mockReset());

    test('rotates a valid token', async () => {
        mockQuery.mockResolvedValueOnce(tokenRow()).mockResolvedValueOnce(userRow());
        const res = mockRes();
        await handler({ method: 'POST', body: { refreshToken: 'r' } }, res);
        expect(res.body).toEqual({ success: true, token: 'jwt:u1', refreshToken: 'new-refresh' });
    });

    test('refuses a reused token', async () => {
        mockQuery.mockResolvedValueOnce(tokenRow({ revoked_at: '2026-01-01' }));
        const res = mockRes();
        await handler({ method: 'POST', body: { refreshToken: 'r' } }, res);
        expect(res.statusCode).toBe(401);
        expect(res.body.code).toBe('TOKEN_REUSED');
    });

    test('refuses a user who must change their password (no new tokens issued)', async () => {
        const issue = require('@/services/staff-refresh-token-service').issueStaffRefreshToken;
        issue.mockClear();
        mockQuery.mockResolvedValueOnce(tokenRow()).mockResolvedValueOnce(userRow({ mustChangePassword: true }));
        const res = mockRes();
        await handler({ method: 'POST', body: { refreshToken: 'r' } }, res);
        expect(res.statusCode).toBe(401);
        expect(res.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
        expect(res.body.token).toBeUndefined();
        expect(issue).not.toHaveBeenCalled();
    });

    test('refuses an inactive user', async () => {
        mockQuery.mockResolvedValueOnce(tokenRow()).mockResolvedValueOnce(userRow({ status: 'inactive' }));
        const res = mockRes();
        await handler({ method: 'POST', body: { refreshToken: 'r' } }, res);
        expect(res.statusCode).toBe(401);
        expect(res.body.code).toBe('ACCOUNT_UNAVAILABLE');
    });
});
