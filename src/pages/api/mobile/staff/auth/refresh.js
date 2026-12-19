// POST { refreshToken } -> { success, token, refreshToken }
// Rotates the refresh token (single use) and issues a new staff access token.

import moment from 'moment';

import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import { staffMobileAuthHandler } from '@/services/staff-mobile-auth-handler';
import {
    STAFF_REFRESH_TOKEN_TYPE,
    hashToken,
    issueStaffRefreshToken,
    signStaffAccessToken,
    staffRefreshTokenGraph as graph,
} from '@/services/staff-refresh-token-service';

const USER_STATUS_TYPE = createGraphType('users', '_id status lockedUntil mustChangePassword')('users');

export default staffMobileAuthHandler({ post: refresh });

async function refresh(req, res) {
    const { refreshToken } = req.body ?? {};
    if (!refreshToken) {
        return res.status(400).json({ success: false, message: 'refreshToken is required' });
    }

    const [stored] = await graph.query(
        queryQl(STAFF_REFRESH_TOKEN_TYPE, { where: { token_hash: { _eq: hashToken(refreshToken) } } })
    ).then(r => r.data?.staff_refresh_tokens ?? []);

    if (!stored) {
        return res.status(401).json({ success: false, code: 'INVALID_REFRESH_TOKEN', message: 'Please sign in again.' });
    }
    if (stored.revoked_at) {
        // Already rotated once: a stale retry or a replayed leak. Can't tell which, so require a fresh login.
        return res.status(401).json({ success: false, code: 'TOKEN_REUSED', message: 'Session no longer valid. Please sign in again.' });
    }
    if (moment().isAfter(moment(stored.expires_at))) {
        return res.status(401).json({ success: false, code: 'EXPIRED', message: 'Session expired. Please sign in again.' });
    }

    // Live check: a deactivated (or HRIS leave-blocked) or locked user loses the app at the next refresh.
    const [user] = await graph.query(
        queryQl(USER_STATUS_TYPE, { where: { _id: { _eq: stored.user_id } } })
    ).then(r => r.data?.users ?? []);
    const locked = user?.lockedUntil && moment().isBefore(moment(user.lockedUntil));
    if (!user || user.status !== 'active' || locked) {
        return res.status(401).json({ success: false, code: 'ACCOUNT_UNAVAILABLE', message: 'Your account is not available. Please sign in again.' });
    }

    // An admin reset (or a temp password) means the user must sign in with the password and change it first;
    // a renewable session must not carry on past that, same as the passkey login.
    if (user.mustChangePassword) {
        return res.status(401).json({ success: false, code: 'PASSWORD_CHANGE_REQUIRED', message: 'Please sign in with your password: it must be changed.' });
    }

    const newRefreshToken = await issueStaffRefreshToken(user._id, { replacesTokenId: stored._id, deviceName: stored.device_name });
    return res.status(200).json({ success: true, token: signStaffAccessToken(user._id), refreshToken: newRefreshToken });
}
