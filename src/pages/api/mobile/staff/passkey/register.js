// Signed-in staff adds a passkey for this phone.
//   GET              -> { options, challengeToken }   (registration options)
//   POST { credential, challengeToken, deviceName, password } -> { success }
//     `password` is the user's CURRENT password. A passkey is a standing way to sign in, so a token alone (stolen, or
//     from a super-password session) must not be able to add one. Wrong passwords count toward the normal lockout.
import { generateRegistrationOptions, verifyRegistrationResponse } from '@simplewebauthn/server';
import { apiHandler } from '@/services/api-handler';
import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, insertQl, queryQl, updateQl } from '@/lib/graph/graph.util';
import { CHALLENGE_TTL, expectedOrigins, rpID } from '@/lib/staff-passkey';
import { generateUUID } from '@/lib/utils';
import { logAudit } from '@/lib/audit';
import { serverRuntimeConfig } from '@/lib/runtime-config';
import jwt from 'jsonwebtoken';
import moment from 'moment';

const bcrypt = require('bcryptjs');

const graph = new GraphProvider();
const USER = createGraphType('users', '_id firstName lastName email status')('users');
const KEYS = createGraphType('staff_passkeys', '_id user_id credential_id transports revoked_at');
const MAX_PER_USER = 5;
const MAX_ATTEMPTS = 5;   // same as /api/v2/authenticate
const LOCK_MINUTES = 15;
const PW_USER = createGraphType('users', '_id password loginAttempts lockedUntil')('users');

// { ok: true } or { ok: false, message }
async function checkCurrentPassword(userId, password) {
    if (typeof password !== 'string' || !password) return { ok: false, message: 'Enter your current password to add a passkey.' };
    const [u] = await graph.query(queryQl(PW_USER, { where: { _id: { _eq: userId } } })).then((r) => r.data?.users ?? []);
    if (!u?.password) return { ok: false, message: 'Current password is incorrect.' };
    if (u.lockedUntil && moment().isBefore(moment(u.lockedUntil))) return { ok: false, message: 'Account locked due to too many failed attempts. Try again later.' };
    if (bcrypt.compareSync(password.trim(), u.password)) {
        if (u.loginAttempts) await graph.mutation(updateQl(PW_USER, { set: { loginAttempts: 0, lockedUntil: null }, where: { _id: { _eq: userId } } }));
        return { ok: true };
    }
    const attempts = (u.loginAttempts || 0) + 1;
    await graph.mutation(updateQl(PW_USER, { set: { loginAttempts: attempts, lockedUntil: attempts >= MAX_ATTEMPTS ? moment().add(LOCK_MINUTES, 'minutes').toISOString() : null }, where: { _id: { _eq: userId } } }));
    return { ok: false, message: 'Current password is incorrect.' };
}

export default apiHandler({ get: options, post: verify });

async function activeKeys(userId) {
    return graph.query(queryQl(KEYS('k'), { where: { user_id: { _eq: userId }, revoked_at: { _is_null: true } } })).then((r) => r.data?.k ?? []);
}

async function options(req, res) {
    const userId = req.auth.sub;
    const [user] = await graph.query(queryQl(USER, { where: { _id: { _eq: userId } } })).then((r) => r.data?.users ?? []);
    if (!user) return res.status(200).json({ success: false, message: 'User not found.' });
    const keys = await activeKeys(userId);
    if (keys.length >= MAX_PER_USER) return res.status(200).json({ success: false, message: `You already have ${MAX_PER_USER} passkeys. Remove one first.` });
    const opts = await generateRegistrationOptions({
        rpName: 'AmberCash LMS', rpID: rpID(), userID: new TextEncoder().encode(userId),
        userName: user.email, userDisplayName: `${user.firstName} ${user.lastName}`,
        attestationType: 'none',
        authenticatorSelection: { residentKey: 'required', userVerification: 'required', authenticatorAttachment: 'platform' },
        excludeCredentials: keys.map((k) => ({ id: k.credential_id, type: 'public-key' })),
    });
    const challengeToken = jwt.sign({ userId, challenge: opts.challenge, purpose: 'passkey-register' }, serverRuntimeConfig.secret, { expiresIn: CHALLENGE_TTL });
    return res.status(200).json({ success: true, options: opts, challengeToken });
}

async function verify(req, res) {
    const userId = req.auth.sub;
    const { credential, challengeToken, deviceName, password } = req.body || {};
    if (!credential || !challengeToken) return res.status(200).json({ success: false, message: 'credential and challengeToken are required.' });
    let decoded;
    try {
        decoded = jwt.verify(challengeToken, serverRuntimeConfig.secret);
    } catch {
        return res.status(200).json({ success: false, message: 'The request expired. Please try again.' });
    }
    if (decoded.userId !== userId || decoded.purpose !== 'passkey-register') return res.status(200).json({ success: false, message: 'Token mismatch.' });
    const pw = await checkCurrentPassword(userId, password);
    if (!pw.ok) return res.status(200).json({ success: false, message: pw.message });
    let v;
    try {
        v = await verifyRegistrationResponse({
            response: credential, expectedChallenge: decoded.challenge, expectedOrigin: expectedOrigins(),
            expectedRPID: rpID(), requireUserVerification: true,
        });
    } catch (e) {
        return res.status(200).json({ success: false, message: e.message || 'Passkey could not be verified.' });
    }
    if (!v.verified || !v.registrationInfo) return res.status(200).json({ success: false, message: 'Passkey could not be verified.' });
    const cred = v.registrationInfo.credential;
    await graph.mutation(insertQl(KEYS('ins'), { objects: [{
        _id: generateUUID(), user_id: userId, credential_id: cred.id,
        public_key: Buffer.from(cred.publicKey).toString('base64'), counter: cred.counter ?? 0,
        transports: credential.response?.transports ?? null,
        device_name: typeof deviceName === 'string' ? deviceName.slice(0, 100) : null,
    }] }));
    await logAudit(req, { action: 'PASSKEY_ADDED', category: 'AUTH', severity: 'INFO', description: `Passkey added on ${deviceName || 'a phone'}` }).catch(() => undefined);
    return res.status(200).json({ success: true });
}
