// Sign in to the staff app with a passkey (no password). Public.
//   GET               -> { options, challengeToken }  (discoverable: the phone picks the account)
//   POST { credential, challengeToken, deviceName } -> same answer as /api/mobile/staff/auth/login
import { generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { staffMobileAuthHandler } from '@/services/staff-mobile-auth-handler';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl, updateQl } from '@/lib/graph/graph.util';
import { b64urlToBytes, CHALLENGE_TTL, expectedOrigins, passkeyLoginBlock, rpID } from '@/lib/staff-passkey';
import { issueStaffRefreshToken, signStaffAccessToken } from '@/services/staff-refresh-token-service';
import { logAudit } from '@/lib/audit';
import getConfig from 'next/config';
import jwt from 'jsonwebtoken';
import moment from 'moment';

const { serverRuntimeConfig } = getConfig();
const graph = new GraphProvider();
const KEYS = createGraphType('staff_passkeys', '_id user_id credential_id public_key counter revoked_at');
const USER = createGraphType('users', `
    _id firstName lastName email number position logged status lastLogin dateAdded role root dateModified
    designatedBranch designatedBranchId transactionType weeklyScheduleType areaId regionId divisionId
    profile loNo lockedUntil mustChangePassword employee_no
`);

export default staffMobileAuthHandler({ get: options, post: login });

async function options(req, res) {
    const opts = await generateAuthenticationOptions({ rpID: rpID(), userVerification: 'required', allowCredentials: [] });
    const challengeToken = jwt.sign({ challenge: opts.challenge, purpose: 'passkey-login' }, serverRuntimeConfig.secret, { expiresIn: CHALLENGE_TTL });
    return res.status(200).json({ success: true, options: opts, challengeToken });
}

const refuse = (res, message, code = 401) => res.status(code).json({ success: false, error: true, message });

async function login(req, res) {
    const { credential, challengeToken, deviceName } = req.body || {};
    if (!credential?.id || !challengeToken) return refuse(res, 'credential and challengeToken are required.', 400);
    let decoded;
    try {
        decoded = jwt.verify(challengeToken, serverRuntimeConfig.secret);
    } catch {
        return refuse(res, 'The sign-in request expired. Please try again.');
    }
    if (decoded.purpose !== 'passkey-login') return refuse(res, 'Invalid sign-in request.');

    const [key] = await graph.query(queryQl(KEYS('k'), { where: { credential_id: { _eq: credential.id } } })).then((r) => r.data?.k ?? []);
    if (!key || key.revoked_at) return refuse(res, 'This passkey was removed. Sign in with your password.');

    let v;
    try {
        v = await verifyAuthenticationResponse({
            response: credential, expectedChallenge: decoded.challenge, expectedOrigin: expectedOrigins(), expectedRPID: rpID(),
            credential: { id: key.credential_id, publicKey: new Uint8Array(Buffer.from(key.public_key, 'base64')), counter: Number(key.counter) || 0 },
            requireUserVerification: true,
        });
    } catch (e) {
        return refuse(res, 'Passkey could not be verified.');
    }
    if (!v.verified) return refuse(res, 'Passkey could not be verified.');
    // The authenticator's user handle must be the account the key was registered to.
    const handle = credential.response?.userHandle ? Buffer.from(b64urlToBytes(credential.response.userHandle)).toString() : key.user_id;
    if (handle !== key.user_id) return refuse(res, 'Passkey does not match its account.');

    const [user] = await graph.query(queryQl(USER('u'), { where: { _id: { _eq: key.user_id } } })).then((r) => r.data?.u ?? []);
    const block = passkeyLoginBlock(user);
    if (block) return refuse(res, block, 403);

    await graph.mutation(updateQl(KEYS('upd'), { where: { _id: { _eq: key._id } }, set: { counter: v.authenticationInfo.newCounter, last_used_at: moment().toISOString() } }));
    await graph.mutation(updateQl(USER('uu'), { where: { _id: { _eq: user._id } }, set: { logged: true, lastLogin: moment().format('YYYY-MM-DD') } })).catch(() => undefined);
    const token = signStaffAccessToken(user._id);
    const refreshToken = await issueStaffRefreshToken(user._id, { deviceName: typeof deviceName === 'string' ? deviceName.slice(0, 100) : null });
    req.auth = { sub: user._id };
    await logAudit(req, { action: 'LOGIN_PASSKEY', category: 'AUTH', severity: 'INFO', description: 'Signed in to the staff app with a passkey' }).catch(() => undefined);
    const { mustChangePassword: _m, lockedUntil: _l, ...safe } = user;
    return res.status(200).json({ success: true, user: { ...safe, __api_version: 'v2', token, refreshToken } });
}
