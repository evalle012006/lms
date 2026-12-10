// POST { refreshToken } — revokes it. Always succeeds: sign-out must never be blocked.

import { staffMobileAuthHandler } from '@/services/staff-mobile-auth-handler';
import { revokeStaffRefreshToken } from '@/services/staff-refresh-token-service';

export default staffMobileAuthHandler({ post: logout });

async function logout(req, res) {
    const { refreshToken } = req.body ?? {};
    if (refreshToken) {
        try {
            await revokeStaffRefreshToken(refreshToken);
        } catch (error) {
            console.error('staff logout error:', error);
        }
    }
    return res.status(200).json({ success: true });
}
