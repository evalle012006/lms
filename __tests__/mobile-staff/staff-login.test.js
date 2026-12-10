jest.mock('@/pages/api/v2/authenticate', () => ({ authenticate: jest.fn() }));
jest.mock('@/services/staff-refresh-token-service', () => ({ issueStaffRefreshToken: jest.fn(async () => 'raw-refresh') }));

import handler from '@/pages/api/mobile/staff/auth/login';
import { authenticate } from '@/pages/api/v2/authenticate';
import { issueStaffRefreshToken } from '@/services/staff-refresh-token-service';

function mockRes() {
    const res = { statusCode: null, body: null };
    res.status = jest.fn((c) => { res.statusCode = c; return res; });
    res.json = jest.fn((b) => { res.body = b; return res; });
    res.end = jest.fn(() => res);
    return res;
}

// authenticate() answers the way the real one does: status().setHeader().end(JSON string)
function answer(body, authMethod) {
    authenticate.mockImplementation(async (req, res) => {
        if (authMethod) req.authMethod = authMethod;
        res.status(200).setHeader('Content-Type', 'application/json').end(JSON.stringify(body));
    });
}

const okUser = { _id: 'u1', email: 'lo@x.com', role: { rep: 4 }, token: 'jwt', password: 'hash', biometricPublicKey: 'pk', loginAttempts: 0 };

describe('POST /api/mobile/staff/auth/login', () => {
    beforeEach(() => jest.clearAllMocks());

    test('passes a failed login through unchanged and issues no refresh token', async () => {
        answer({ error: true, message: 'Email or Password is incorrect' });
        const res = mockRes();
        await handler({ method: 'POST', body: { username: 'a', password: 'b' } }, res);
        expect(res.body).toEqual({ error: true, message: 'Email or Password is incorrect' });
        expect(issueStaffRefreshToken).not.toHaveBeenCalled();
    });

    test('adds a refresh token and strips secrets on success', async () => {
        answer({ success: true, user: okUser }, 'user_password');
        const res = mockRes();
        await handler({ method: 'POST', body: { username: 'a', password: 'b', deviceName: 'Pixel' } }, res);
        expect(res.body.success).toBe(true);
        expect(res.body.user.refreshToken).toBe('raw-refresh');
        expect(res.body.user.token).toBe('jwt');
        expect(res.body.user.password).toBeUndefined();
        expect(res.body.user.biometricPublicKey).toBeUndefined();
        expect(issueStaffRefreshToken).toHaveBeenCalledWith('u1', { deviceName: 'Pixel' });
    });

    test('super-password login gets no refresh token', async () => {
        answer({ success: true, user: okUser }, 'super_password');
        const res = mockRes();
        await handler({ method: 'POST', body: { username: 'a', password: 'b' } }, res);
        expect(res.body.user.refreshToken).toBeNull();
        expect(issueStaffRefreshToken).not.toHaveBeenCalled();
    });

    test('rejects GET', async () => {
        const res = mockRes();
        await handler({ method: 'GET' }, res);
        expect(res.statusCode).toBe(405);
    });
});
