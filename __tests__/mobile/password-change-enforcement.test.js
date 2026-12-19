// Server-side enforcement of the forced password change for mobile clients
// (lib/client-password-change.js, services/client-jwt-middleware.js).

const SECRET = 'test-client-secret';

jest.mock('@/lib/runtime-config', () => ({ serverRuntimeConfig: { clientSecret: 'test-client-secret', secret: 'staff-secret' }, publicRuntimeConfig: {} }));

const mockGraph = { query: jest.fn(), mutation: jest.fn() };
jest.mock('@/lib/graph/graph.provider', () => ({
    GraphProvider: jest.fn().mockImplementation(() => mockGraph),
}));
jest.mock('@/lib/graph/graph.util', () => ({
    createGraphType: (name, fields) => (alias) => ({ name, fields, alias }),
    queryQl: (type, opts) => ({ op: 'query', type, opts }),
    updateQl: (type, opts) => ({ op: 'update', type, opts }),
    insertQl: (type, opts) => ({ op: 'insert', type, opts }),
}));
jest.mock('@/services/error-handler', () => ({
    errorHandler: (err, res) => res.status(500).json({ success: false, message: err.message }),
}));
jest.mock('@/services/refresh-token-service', () => ({
    issueRefreshToken: jest.fn(async () => 'new-refresh-token'),
    hashToken: (t) => `hash:${t}`,
}));
jest.mock('@/lib/password-login-settings', () => ({ isPasswordLoginEnabled: jest.fn(async () => true) }));

const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { clientJwtMiddleware } = require('@/services/client-jwt-middleware');
const { clientApiHandler } = require('@/services/client-api-handler');
const {
    PASSWORD_CHANGE_REQUIRED_CODE,
    buildClientTokenPayload,
    isPasswordChangeAllowedPath,
    requiresPasswordChange,
} = require('@/lib/client-password-change');
const loginPassword = require('@/pages/api/mobile/auth/login-password').default;
const refresh = require('@/pages/api/mobile/auth/refresh').default;

function mockRes() {
    return {
        statusCode: 200,
        body: undefined,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
        end(body) { this.body = body; return this; },
    };
}

function sign(payload, opts = {}) {
    return jwt.sign(payload, SECRET, { expiresIn: '30m', ...opts });
}

const BASE = { typ: 'client', clientAccountId: 'acct-1', clientId: 'client-1' };

// Routes graph queries by table name to canned rows.
function rows(byTable) {
    mockGraph.query.mockImplementation(async (q) => {
        const table = q.type.alias;
        const v = byTable[table];
        if (v instanceof Error) throw v;
        return { data: { [table]: typeof v === 'function' ? v(q) : (v ?? []) } };
    });
}

beforeEach(() => {
    jest.clearAllMocks();
    mockGraph.query.mockReset();
    mockGraph.mutation.mockReset();
    mockGraph.mutation.mockResolvedValue({ data: {} });
});

describe('policy helpers', () => {
    it('only a literal true means the password is temporary', () => {
        expect(requiresPasswordChange({ password_is_temporary: true })).toBe(true);
        expect(requiresPasswordChange({ password_is_temporary: false })).toBe(false);
        expect(requiresPasswordChange({ password_is_temporary: 'true' })).toBe(false);
        expect(requiresPasswordChange(null)).toBe(false);
    });

    it('adds the pwc claim only when required', () => {
        const account = { _id: 'a', client_id: 'c' };
        expect(buildClientTokenPayload(account)).toEqual({ typ: 'client', clientAccountId: 'a', clientId: 'c' });
        expect(buildClientTokenPayload(account, { mustChangePassword: true })).toEqual({ typ: 'client', clientAccountId: 'a', clientId: 'c', pwc: true });
    });

    it('allows only set-password while a change is pending', () => {
        expect(isPasswordChangeAllowedPath('/api/mobile/auth/set-password')).toBe(true);
        expect(isPasswordChangeAllowedPath('/api/mobile/auth/set-password?x=1')).toBe(true);
        expect(isPasswordChangeAllowedPath('/api/mobile/auth/set-password/')).toBe(true);
        expect(isPasswordChangeAllowedPath('/api/mobile/auth/set-password-other')).toBe(false);
        expect(isPasswordChangeAllowedPath('/api/mobile/clients/me')).toBe(false);
        expect(isPasswordChangeAllowedPath('/api/mobile/loans/list?next=/api/mobile/auth/set-password')).toBe(false);
        expect(isPasswordChangeAllowedPath(undefined)).toBe(false);
    });
});

describe('clientJwtMiddleware: token validation (negative cases)', () => {
    async function call(headers, url = '/api/mobile/clients/me') {
        const req = { headers, url };
        const res = mockRes();
        const ok = await clientJwtMiddleware(req, res);
        return { ok, req, res };
    }

    it('rejects a missing bearer token', async () => {
        const { ok, res } = await call({});
        expect(ok).toBe(false);
        expect(res.statusCode).toBe(401);
    });

    it('rejects a non-Bearer scheme', async () => {
        const { ok } = await call({ authorization: `Basic ${sign(BASE)}` });
        expect(ok).toBe(false);
    });

    it('rejects a token signed with another secret (tampered)', async () => {
        const forged = jwt.sign(BASE, 'not-the-secret');
        const { ok, res } = await call({ authorization: `Bearer ${forged}` });
        expect(ok).toBe(false);
        expect(res.statusCode).toBe(401);
    });

    it('rejects a token whose payload was edited after signing', async () => {
        const [h, , s] = sign(BASE).split('.');
        const evilPayload = Buffer.from(JSON.stringify({ ...BASE, clientId: 'someone-else' })).toString('base64url');
        const { ok } = await call({ authorization: `Bearer ${h}.${evilPayload}.${s}` });
        expect(ok).toBe(false);
    });

    it('rejects alg=none', async () => {
        const unsigned = jwt.sign(BASE, null, { algorithm: 'none' });
        const { ok } = await call({ authorization: `Bearer ${unsigned}` });
        expect(ok).toBe(false);
    });

    it('rejects an expired token', async () => {
        const expired = sign({ ...BASE, iat: Math.floor(Date.now() / 1000) - 3600 }, { expiresIn: '30m' });
        const { ok } = await call({ authorization: `Bearer ${expired}` });
        expect(ok).toBe(false);
    });

    it('rejects a staff token (wrong typ)', async () => {
        const { ok } = await call({ authorization: `Bearer ${sign({ ...BASE, typ: 'staff' })}` });
        expect(ok).toBe(false);
    });

    it('accepts a normal client token without touching the database', async () => {
        const { ok, req } = await call({ authorization: `Bearer ${sign(BASE)}` });
        expect(ok).toBe(true);
        expect(req.auth).toEqual({ clientAccountId: 'acct-1', clientId: 'client-1' });
        expect(mockGraph.query).not.toHaveBeenCalled();
    });
});

describe('clientJwtMiddleware: forced password change', () => {
    const pwcToken = () => sign({ ...BASE, pwc: true });

    async function call(url) {
        const req = { headers: { authorization: `Bearer ${pwcToken()}` }, url };
        const res = mockRes();
        const ok = await clientJwtMiddleware(req, res);
        return { ok, req, res };
    }

    it.each([
        '/api/mobile/clients/me',
        '/api/mobile/loans/list',
        '/api/mobile/loans/payments?loanId=l1',
        '/api/mobile/group-collection/submit',
        '/api/mobile/clients/photo-url?type=governmentId',
    ])('blocks %s while the temporary password is still in place', async (url) => {
        rows({ client_accounts: [{ _id: 'acct-1', password_is_temporary: true }] });
        const { ok, res } = await call(url);
        expect(ok).toBe(false);
        expect(res.statusCode).toBe(403);
        expect(res.body.code).toBe(PASSWORD_CHANGE_REQUIRED_CODE);
    });

    it('allows set-password while the change is pending', async () => {
        rows({ client_accounts: [{ _id: 'acct-1', password_is_temporary: true }] });
        const { ok, req } = await call('/api/mobile/auth/set-password');
        expect(ok).toBe(true);
        expect(req.auth.passwordChangeRequired).toBe(true);
    });

    it('lifts the restriction as soon as the password has been changed (same token)', async () => {
        rows({ client_accounts: [{ _id: 'acct-1', password_is_temporary: false }] });
        const { ok, req } = await call('/api/mobile/clients/me');
        expect(ok).toBe(true);
        expect(req.auth.passwordChangeRequired).toBeUndefined();
    });

    it('fails closed (503) if the account state cannot be read', async () => {
        rows({ client_accounts: new Error('graph down') });
        const { ok, res } = await call('/api/mobile/clients/me');
        expect(ok).toBe(false);
        expect(res.statusCode).toBe(503);
    });

    it('rejects a pwc token for an account that no longer exists', async () => {
        rows({ client_accounts: [] });
        const { ok, res } = await call('/api/mobile/clients/me');
        expect(ok).toBe(false);
        expect(res.statusCode).toBe(401);
    });

    it('cannot be bypassed by stripping the claim (signature breaks)', async () => {
        const [h, , s] = pwcToken().split('.');
        const stripped = Buffer.from(JSON.stringify(BASE)).toString('base64url');
        const req = { headers: { authorization: `Bearer ${h}.${stripped}.${s}` }, url: '/api/mobile/clients/me' };
        const res = mockRes();
        expect(await clientJwtMiddleware(req, res)).toBe(false);
        expect(res.statusCode).toBe(401);
    });

    it('is enforced for real routes through clientApiHandler', async () => {
        rows({ client_accounts: [{ _id: 'acct-1', password_is_temporary: true }] });
        const handler = jest.fn((req, res) => res.status(200).json({ success: true, data: 'secret profile' }));
        const route = clientApiHandler({ get: handler });
        const res = mockRes();
        await route({ method: 'GET', url: '/api/mobile/clients/me', headers: { authorization: `Bearer ${pwcToken()}` } }, res);
        expect(handler).not.toHaveBeenCalled();
        expect(res.statusCode).toBe(403);
        expect(JSON.stringify(res.body)).not.toContain('secret profile');
    });
});

describe('token issuance', () => {
    const hash = bcrypt.hashSync('Temp-1234', 4);

    function loginRows(isTemporary) {
        rows({
            client_accounts: [{ _id: 'acct-1', client_id: 'client-1', status: 'active', password_hash: hash, failed_password_attempts: 0, password_is_temporary: isTemporary }],
            clients: [{ _id: 'client-1', status: 'active', governmentIdNumber: 'X' }],
        });
    }

    async function login(password = 'Temp-1234') {
        const res = mockRes();
        await loginPassword({ method: 'POST', url: '/api/mobile/auth/login-password', headers: {}, body: { identifier: '09171234567', password } }, res);
        return res;
    }

    it('login with a temporary password returns mustChangePassword and a restricted token', async () => {
        loginRows(true);
        const res = await login();
        expect(res.statusCode).toBe(200);
        expect(res.body.mustChangePassword).toBe(true);
        expect(jwt.verify(res.body.token, SECRET).pwc).toBe(true);
    });

    it('login with a normal password returns an unrestricted token', async () => {
        loginRows(false);
        const res = await login();
        expect(res.body.mustChangePassword).toBe(false);
        expect(jwt.verify(res.body.token, SECRET).pwc).toBeUndefined();
    });

    it('a wrong password issues no token', async () => {
        loginRows(true);
        const res = await login('wrong');
        expect(res.statusCode).toBe(401);
        expect(res.body.token).toBeUndefined();
    });

    function refreshRows(isTemporary) {
        rows({
            client_refresh_tokens: [{ _id: 'rt-1', client_account_id: 'acct-1', expires_at: new Date(Date.now() + 86400000).toISOString(), revoked_at: null }],
            client_accounts: [{ _id: 'acct-1', client_id: 'client-1', status: 'active', password_is_temporary: isTemporary }],
            clients: [{ _id: 'client-1', status: 'active' }],
        });
    }

    async function doRefresh() {
        const res = mockRes();
        await refresh({ method: 'POST', url: '/api/mobile/auth/refresh', headers: {}, body: { refreshToken: 'rt' } }, res);
        return res;
    }

    it('refreshing cannot shed the restriction while the password is still temporary', async () => {
        refreshRows(true);
        const res = await doRefresh();
        expect(res.statusCode).toBe(200);
        expect(res.body.mustChangePassword).toBe(true);
        expect(jwt.verify(res.body.token, SECRET).pwc).toBe(true);
    });

    it('refresh after the change issues an unrestricted token', async () => {
        refreshRows(false);
        const res = await doRefresh();
        expect(res.body.mustChangePassword).toBe(false);
        expect(jwt.verify(res.body.token, SECRET).pwc).toBeUndefined();
    });

    it('a revoked (reused) refresh token issues nothing', async () => {
        rows({ client_refresh_tokens: [{ _id: 'rt-1', client_account_id: 'acct-1', expires_at: new Date(Date.now() + 86400000).toISOString(), revoked_at: new Date().toISOString() }] });
        const res = await doRefresh();
        expect(res.statusCode).toBe(401);
        expect(res.body.code).toBe('TOKEN_REUSED');
        expect(res.body.token).toBeUndefined();
    });
});
