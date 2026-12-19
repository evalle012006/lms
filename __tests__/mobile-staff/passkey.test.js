// Staff app passkeys (lib/staff-passkey.js, api/mobile/staff/passkey/*).
process.env.NEXT_PUBLIC_WEBAUTHN_RP_ID = 'lmsv2.example.com';
process.env.NEXT_PUBLIC_WEBAUTHN_ORIGIN = 'https://lmsv2.example.com';
process.env.STAFF_APP_ANDROID_ORIGINS = 'android:apk-key-hash:abc';
process.env.STAFF_APP_ANDROID_PACKAGE = 'com.example.app';
process.env.STAFF_APP_ANDROID_SHA256 = 'AA:BB';

jest.mock('@/lib/runtime-config', () => ({ serverRuntimeConfig: { secret: 'staff-secret' } }));
const mockGraph = { query: jest.fn(), mutation: jest.fn() };
jest.mock('@/lib/graph/graph.provider', () => ({ GraphProvider: jest.fn().mockImplementation(() => mockGraph) }));
jest.mock('@/lib/graph/graph.util', () => ({
    createGraphType: (name) => (alias) => ({ name, alias: alias ?? name }),
    queryQl: (type, opts) => ({ op: 'query', type, opts }),
    insertQl: (type, opts) => ({ op: 'insert', type, opts }),
    updateQl: (type, opts) => ({ op: 'update', type, opts }),
}));
jest.mock('@/services/api-handler', () => ({ apiHandler: (h) => (req, res) => h[req.method.toLowerCase()](req, res) }));
jest.mock('@/lib/audit', () => ({ logAudit: jest.fn(async () => undefined) }));
jest.mock('@/lib/utils', () => ({ generateUUID: () => 'uuid-1' }));
jest.mock('@/services/staff-refresh-token-service', () => ({
    signStaffAccessToken: (id) => `access-${id}`,
    issueStaffRefreshToken: jest.fn(async () => 'refresh-1'),
}));
const mockUsers = {};
jest.mock('@/lib/graph.functions', () => ({ findUserById: jest.fn(async (id) => mockUsers[id] ?? null) }));
const mockWebauthn = {
    generateRegistrationOptions: jest.fn(async () => ({ challenge: 'reg-ch' })),
    verifyRegistrationResponse: jest.fn(),
    generateAuthenticationOptions: jest.fn(async () => ({ challenge: 'auth-ch' })),
    verifyAuthenticationResponse: jest.fn(),
};
jest.mock('@simplewebauthn/server', () => mockWebauthn);

const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const PW = 'My-Current-Pw1';
const PW_ROW = { _id: 'u1', password: bcrypt.hashSync(PW, 4), loginAttempts: 0, lockedUntil: null };
const { assetLinks, expectedOrigins, passkeyLoginBlock } = require('@/lib/staff-passkey');
const register = require('@/pages/api/mobile/staff/passkey/register').default;
const login = require('@/pages/api/mobile/staff/passkey/login').default;
const manage = require('@/pages/api/mobile/staff/passkey/index').default;

const res = () => ({ statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; } });
const call = async (h, req) => { const r = res(); await h({ headers: {}, query: {}, ...req }, r); return r; };
const tok = (p, opts = { expiresIn: '5m' }) => jwt.sign(p, 'staff-secret', opts);
const ACTIVE = { _id: 'u1', status: 'active', email: 'a@x', firstName: 'A', lastName: 'B', role: { rep: 4 } };
const KEY = { _id: 'k1', user_id: 'u1', credential_id: 'cred-1', public_key: Buffer.from([1, 2]).toString('base64'), counter: 3, revoked_at: null };
const b64url = (s) => Buffer.from(s).toString('base64url');

function rows(map) {
    mockGraph.query.mockImplementation(async (q) => ({ data: { [q.type.alias]: map[q.type.alias] ?? [] } }));
}
beforeEach(() => {
    jest.clearAllMocks();
    mockGraph.mutation.mockResolvedValue({});
});

describe('config and rules', () => {
    it('accepts the web origin and the Android app origins', () => {
        expect(expectedOrigins()).toEqual(['https://lmsv2.example.com', 'android:apk-key-hash:abc']);
    });
    it('assetlinks has get_login_creds for the app', () => {
        expect(assetLinks()[0].relation).toContain('delegate_permission/common.get_login_creds');
        expect(assetLinks()[0].target.package_name).toBe('com.example.app');
    });
    it.each([
        [null, /not linked/],
        [{ ...ACTIVE, status: 'inactive' }, /not active/],
        [{ ...ACTIVE, lockedUntil: new Date(Date.now() + 60000).toISOString() }, /locked/],
        [{ ...ACTIVE, mustChangePassword: true }, /password first/],
    ])('NEGATIVE: blocks %#', (u, msg) => expect(passkeyLoginBlock(u)).toMatch(msg));
    it('an active account may sign in', () => expect(passkeyLoginBlock(ACTIVE)).toBeNull());
});

describe('register', () => {
    it('options: requires user verification and excludes existing keys', async () => {
        rows({ users: [ACTIVE], k: [KEY] });
        const r = await call(register, { method: 'GET', auth: { sub: 'u1' } });
        expect(r.body.success).toBe(true);
        const o = mockWebauthn.generateRegistrationOptions.mock.calls[0][0];
        expect(o.authenticatorSelection.userVerification).toBe('required');
        expect(o.excludeCredentials).toEqual([{ id: 'cred-1', type: 'public-key' }]);
    });
    it('NEGATIVE: at most 5 passkeys', async () => {
        rows({ users: [ACTIVE], k: [1, 2, 3, 4, 5].map((i) => ({ ...KEY, _id: `k${i}` })) });
        expect((await call(register, { method: 'GET', auth: { sub: 'u1' } })).body.success).toBe(false);
    });
    it('verify: saves the key on success', async () => {
        rows({ users: [PW_ROW] });
        mockWebauthn.verifyRegistrationResponse.mockResolvedValue({ verified: true, registrationInfo: { credential: { id: 'cred-9', publicKey: new Uint8Array([9]), counter: 0 } } });
        const r = await call(register, { method: 'POST', auth: { sub: 'u1' }, body: { credential: { id: 'cred-9', response: {} }, challengeToken: tok({ userId: 'u1', challenge: 'c', purpose: 'passkey-register' }), deviceName: 'Pixel', password: PW } });
        expect(r.body.success).toBe(true);
        expect(mockGraph.mutation.mock.calls[0][0].opts.objects[0]).toMatchObject({ user_id: 'u1', credential_id: 'cred-9', device_name: 'Pixel' });
        expect(mockWebauthn.verifyRegistrationResponse.mock.calls[0][0].expectedOrigin).toContain('android:apk-key-hash:abc');
    });
    it("NEGATIVE: another user's challenge token is refused", async () => {
        const r = await call(register, { method: 'POST', auth: { sub: 'u1' }, body: { credential: {}, challengeToken: tok({ userId: 'u2', challenge: 'c', purpose: 'passkey-register' }) } });
        expect(r.body.success).toBe(false);
        expect(mockGraph.mutation).not.toHaveBeenCalled();
    });
    it('NEGATIVE: a login challenge cannot be used to register', async () => {
        const r = await call(register, { method: 'POST', auth: { sub: 'u1' }, body: { credential: {}, challengeToken: tok({ userId: 'u1', challenge: 'c', purpose: 'passkey-login' }) } });
        expect(r.body.success).toBe(false);
    });
    it('NEGATIVE: a failed verification saves nothing', async () => {
        rows({ users: [PW_ROW] });
        mockWebauthn.verifyRegistrationResponse.mockRejectedValue(new Error('Unexpected origin'));
        const r = await call(register, { method: 'POST', auth: { sub: 'u1' }, body: { credential: {}, challengeToken: tok({ userId: 'u1', challenge: 'c', purpose: 'passkey-register' }), password: PW } });
        expect(r.body).toMatchObject({ success: false, message: 'Unexpected origin' });
        expect(mockGraph.mutation).not.toHaveBeenCalled();
    });
    it('NEGATIVE: no password, no passkey (a bare token cannot add one)', async () => {
        rows({ users: [PW_ROW] });
        const r = await call(register, { method: 'POST', auth: { sub: 'u1' }, body: { credential: { id: 'x', response: {} }, challengeToken: tok({ userId: 'u1', challenge: 'c', purpose: 'passkey-register' }) } });
        expect(r.body.success).toBe(false);
        expect(mockWebauthn.verifyRegistrationResponse).not.toHaveBeenCalled();
        expect(mockGraph.mutation).not.toHaveBeenCalled();
    });
    it('NEGATIVE: a wrong password adds nothing and counts as a failed attempt', async () => {
        rows({ users: [PW_ROW] });
        const r = await call(register, { method: 'POST', auth: { sub: 'u1' }, body: { credential: { id: 'x', response: {} }, challengeToken: tok({ userId: 'u1', challenge: 'c', purpose: 'passkey-register' }), password: 'nope' } });
        expect(r.body).toMatchObject({ success: false, message: 'Current password is incorrect.' });
        expect(mockWebauthn.verifyRegistrationResponse).not.toHaveBeenCalled();
        expect(mockGraph.mutation.mock.calls[0][0].opts.set.loginAttempts).toBe(1);
    });
    it('NEGATIVE: the 5th wrong password locks the account', async () => {
        rows({ users: [{ ...PW_ROW, loginAttempts: 4 }] });
        await call(register, { method: 'POST', auth: { sub: 'u1' }, body: { credential: { id: 'x', response: {} }, challengeToken: tok({ userId: 'u1', challenge: 'c', purpose: 'passkey-register' }), password: 'nope' } });
        expect(mockGraph.mutation.mock.calls[0][0].opts.set.lockedUntil).toBeTruthy();
    });
    it('NEGATIVE: a locked account is refused even with the right password', async () => {
        rows({ users: [{ ...PW_ROW, lockedUntil: new Date(Date.now() + 600000).toISOString() }] });
        const r = await call(register, { method: 'POST', auth: { sub: 'u1' }, body: { credential: { id: 'x', response: {} }, challengeToken: tok({ userId: 'u1', challenge: 'c', purpose: 'passkey-register' }), password: PW } });
        expect(r.body.success).toBe(false);
        expect(mockWebauthn.verifyRegistrationResponse).not.toHaveBeenCalled();
    });
});

describe('login', () => {
    const body = (extra = {}) => ({ credential: { id: 'cred-1', response: { userHandle: b64url('u1') } }, challengeToken: tok({ challenge: 'auth-ch', purpose: 'passkey-login' }), ...extra });

    it('signs in: same answer shape as the password login, counter updated', async () => {
        rows({ k: [KEY], u: [ACTIVE] });
        mockWebauthn.verifyAuthenticationResponse.mockResolvedValue({ verified: true, authenticationInfo: { newCounter: 4 } });
        const r = await call(login, { method: 'POST', body: body() });
        expect(r.body.success).toBe(true);
        expect(r.body.user).toMatchObject({ _id: 'u1', token: 'access-u1', refreshToken: 'refresh-1' });
        expect(mockWebauthn.verifyAuthenticationResponse.mock.calls[0][0].requireUserVerification).toBe(true);
        expect(mockGraph.mutation.mock.calls[0][0].opts.set.counter).toBe(4);
    });
    it('NEGATIVE: an expired challenge is refused', async () => {
        const r = await call(login, { method: 'POST', body: body({ challengeToken: tok({ challenge: 'c', purpose: 'passkey-login' }, { expiresIn: -10 }) }) });
        expect(r.statusCode).toBe(401);
    });
    it('NEGATIVE: a removed passkey is refused', async () => {
        rows({ k: [{ ...KEY, revoked_at: '2026-01-01' }] });
        expect((await call(login, { method: 'POST', body: body() })).body.message).toMatch(/removed/);
    });
    it('NEGATIVE: an unknown passkey is refused', async () => {
        rows({ k: [] });
        expect((await call(login, { method: 'POST', body: body() })).statusCode).toBe(401);
    });
    it('NEGATIVE: a bad signature issues no token', async () => {
        rows({ k: [KEY], u: [ACTIVE] });
        mockWebauthn.verifyAuthenticationResponse.mockRejectedValue(new Error('sig'));
        const r = await call(login, { method: 'POST', body: body() });
        expect(r.statusCode).toBe(401);
        expect(mockGraph.mutation).not.toHaveBeenCalled();
    });
    it('NEGATIVE: user handle of another account is refused', async () => {
        rows({ k: [KEY], u: [ACTIVE] });
        mockWebauthn.verifyAuthenticationResponse.mockResolvedValue({ verified: true, authenticationInfo: { newCounter: 4 } });
        const r = await call(login, { method: 'POST', body: body({ credential: { id: 'cred-1', response: { userHandle: b64url('u2') } } }) });
        expect(r.body.message).toMatch(/does not match/);
    });
    it('NEGATIVE: an inactive (on leave) account gets no token', async () => {
        rows({ k: [KEY], u: [{ ...ACTIVE, status: 'inactive' }] });
        mockWebauthn.verifyAuthenticationResponse.mockResolvedValue({ verified: true, authenticationInfo: { newCounter: 4 } });
        const r = await call(login, { method: 'POST', body: body() });
        expect(r.statusCode).toBe(403);
        expect(r.body.user).toBeUndefined();
    });
});

describe('manage', () => {
    Object.assign(mockUsers, {
        lo: { _id: 'lo', role: { rep: 4 }, designatedBranchId: 'b1' },
        bm: { _id: 'bm', role: { rep: 3, shortCode: 'branch_manager' }, designatedBranchId: 'b1' },
        am: { _id: 'am', role: { rep: 2, shortCode: 'area_admin' }, designatedBranchId: 'b1' },
        cash: { _id: 'cash', role: { rep: 3, shortCode: 'cashier' }, designatedBranchId: 'b1' },
        adm: { _id: 'adm', role: { rep: 1, shortCode: 'admin' }, designatedBranchId: 'b0' },
        sup: { _id: 'sup', role: { rep: 1, shortCode: 'support' }, designatedBranchId: 'b0' },
    });
    it("NEGATIVE: cannot remove someone else's passkey", async () => {
        rows({ k: [{ ...KEY, user_id: 'other' }] });
        expect((await call(manage, { method: 'POST', auth: { sub: 'u1' }, body: { action: 'remove', id: 'k1' } })).body.success).toBe(false);
    });
    it('removes your own', async () => {
        rows({ k: [KEY] });
        expect((await call(manage, { method: 'POST', auth: { sub: 'u1' }, body: { action: 'remove', id: 'k1' } })).body.success).toBe(true);
    });
    it('admin and support remove all passkeys of a user (lost phone)', async () => {
        for (const who of ['adm', 'sup']) {
            expect((await call(manage, { method: 'POST', auth: { sub: who }, body: { action: 'remove-all', userId: 'lo', reason: 'lost phone' } })).body.success).toBe(true);
        }
    });
    it('NEGATIVE: branch manager, supervisor and cashier can no longer remove all', async () => {
        for (const who of ['bm', 'am', 'cash']) {
            expect((await call(manage, { method: 'POST', auth: { sub: who }, body: { action: 'remove-all', userId: 'lo', reason: 'lost phone' } })).body.success).toBe(false);
        }
    });
    it('NEGATIVE: admin must still give a reason', async () => {
        expect((await call(manage, { method: 'POST', auth: { sub: 'adm' }, body: { action: 'remove-all', userId: 'lo', reason: 'x' } })).body.success).toBe(false);
    });
    it('NEGATIVE: an LO cannot remove all', async () => {
        expect((await call(manage, { method: 'POST', auth: { sub: 'lo' }, body: { action: 'remove-all', userId: 'lo', reason: 'lost phone' } })).body.success).toBe(false);
    });
});
