// POST { username, password, deviceName? }
// Runs the web staff login (/api/v2/authenticate) unchanged, so lockout, leave
// blocks, password rules and audit logging stay in one place, then adds a
// refresh token so the mobile app can renew the 4-hour access token.

import { authenticate } from '@/pages/api/v2/authenticate';
import { staffMobileAuthHandler } from '@/services/staff-mobile-auth-handler';
import { issueStaffRefreshToken } from '@/services/staff-refresh-token-service';

export default staffMobileAuthHandler({ post: login });

// Fields the app never needs. The biometric ones belong to the web's WebAuthn login.
const STRIP_FIELDS = ['password', 'biometricCredentialId', 'biometricPublicKey', 'biometricCounter', 'loginAttempts', 'lockedUntil'];

// Collects what authenticate() writes to the response instead of sending it.
function captureResponse() {
    const captured = { statusCode: 200, body: null };
    const res = {
        status(code) { captured.statusCode = code; return res; },
        setHeader() { return res; },
        json(obj) { captured.body = obj; return res; },
        end(str) { captured.body = str ? JSON.parse(str) : null; return res; },
    };
    return { res, captured };
}

async function login(req, res) {
    const { res: fakeRes, captured } = captureResponse();
    await authenticate(req, fakeRes);
    const body = captured.body ?? { error: true, message: 'Login failed.' };

    if (!body.success || !body.user?.token) {
        return res.status(captured.statusCode).json(body);
    }

    const user = { ...body.user };
    STRIP_FIELDS.forEach(f => delete user[f]);

    // A super-password login is an admin stepping in: give it the normal 4-hour
    // session only, never a renewable one.
    let refreshToken = null;
    if (req.authMethod !== 'super_password') {
        const deviceName = typeof req.body?.deviceName === 'string' ? req.body.deviceName.slice(0, 100) : null;
        refreshToken = await issueStaffRefreshToken(user._id, { deviceName });
    }

    return res.status(200).json({ success: true, user: { ...user, refreshToken } });
}
