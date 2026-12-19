// Changing the password ends the staff app's renewable sessions (lost phone must not stay signed in).
const bcrypt = require('bcryptjs');

const mockGraph = { query: jest.fn(), mutation: jest.fn() };
jest.mock('@/lib/graph/graph.provider', () => ({ GraphProvider: jest.fn().mockImplementation(() => mockGraph) }));
jest.mock('@/lib/graph/graph.util', () => ({
    createGraphType: () => () => ({}),
    queryQl: () => ({}),
    updateQl: () => ({}),
}));
jest.mock('@/services/api-handler', () => ({ apiHandler: (h) => (req, res) => h[req.method.toLowerCase()](req, res) }));
const mockRevoke = jest.fn();
jest.mock('@/services/staff-refresh-token-service', () => ({ revokeAllStaffRefreshTokens: (...a) => mockRevoke(...a) }));

const handler = require('@/pages/api/v2/users/change-password').default;

const OLD = 'Old-Password-1';
function mockRes() {
    const res = { headers: {} };
    res.status = jest.fn(() => res);
    res.setHeader = jest.fn(() => res);
    res.end = jest.fn((s) => { res.body = JSON.parse(s); return res; });
    return res;
}
const req = (body) => ({ method: 'POST', auth: { sub: 'u1' }, body });

beforeEach(() => {
    jest.clearAllMocks();
    mockGraph.query.mockResolvedValue({ data: { users: [{ _id: 'u1', password: bcrypt.hashSync(OLD, 4) }] } });
    mockGraph.mutation.mockResolvedValue({ data: { users: { returning: [{ _id: 'u1', password: 'x' }] } } });
    mockRevoke.mockResolvedValue(undefined);
});

test('a successful change revokes every staff refresh token of that user', async () => {
    const res = mockRes();
    await handler(req({ currentPassword: OLD, newPassword: 'Brand-New-Pw-2' }), res);
    expect(res.body.success).toBe(true);
    expect(mockRevoke).toHaveBeenCalledWith('u1');
});

test('a failure while revoking never blocks the password change', async () => {
    mockRevoke.mockRejectedValue(new Error('db down'));
    const res = mockRes();
    await handler(req({ currentPassword: OLD, newPassword: 'Brand-New-Pw-2' }), res);
    expect(res.body.success).toBe(true);
});

test('NEGATIVE: a wrong current password revokes nothing', async () => {
    const res = mockRes();
    await handler(req({ currentPassword: 'wrong-password', newPassword: 'Brand-New-Pw-2' }), res);
    expect(res.body.error).toBe(true);
    expect(mockRevoke).not.toHaveBeenCalled();
});
