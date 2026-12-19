// Refresh tokens for the staff mobile app. Mirrors refresh-token-service.js
// (client passbook app), against the staff_refresh_tokens table.

import crypto from 'crypto';
import moment from 'moment';
import { serverRuntimeConfig } from '@/lib/runtime-config';

import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, insertQl, updateQl } from '@/lib/graph/graph.util';
import { generateUUID } from '@/lib/utils';

const jwt = require('jsonwebtoken');

const graph = new GraphProvider();

export const STAFF_REFRESH_TOKEN_TYPE = createGraphType('staff_refresh_tokens', `
  _id user_id token_hash expires_at revoked_at replaced_by_id device_name
`)('staff_refresh_tokens');

// Staff phones are shared and lost more often than personal ones, so this is
// shorter than the client app's 30 days. A week of not opening the app = sign in again.
const REFRESH_TOKEN_TTL_DAYS = 7;

export function hashToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
}

// Same token the web login issues (sub = users._id, staff secret, 4h), so every
// existing /api/v2 route accepts it unchanged.
export function signStaffAccessToken(userId) {
    return jwt.sign({ sub: userId }, serverRuntimeConfig.secret, { expiresIn: '4h' });
}

export async function issueStaffRefreshToken(userId, { replacesTokenId = null, deviceName = null } = {}) {
    const rawToken = crypto.randomBytes(48).toString('hex');
    const newId = generateUUID();

    await graph.mutation(
        insertQl(STAFF_REFRESH_TOKEN_TYPE, {
            objects: [{
                _id: newId,
                user_id: userId,
                token_hash: hashToken(rawToken),
                expires_at: moment().add(REFRESH_TOKEN_TTL_DAYS, 'days').toISOString(),
                device_name: deviceName,
            }]
        })
    );

    if (replacesTokenId) {
        await graph.mutation(
            updateQl(STAFF_REFRESH_TOKEN_TYPE, {
                set: { replaced_by_id: newId, revoked_at: moment().toISOString() },
                where: { _id: { _eq: replacesTokenId } }
            })
        );
    }

    return rawToken;
}

export async function revokeStaffRefreshToken(rawToken) {
    await graph.mutation(
        updateQl(STAFF_REFRESH_TOKEN_TYPE, {
            set: { revoked_at: moment().toISOString() },
            where: { token_hash: { _eq: hashToken(rawToken) }, revoked_at: { _is_null: true } }
        })
    );
}

// Every active refresh token of a user (password changed, account secured).
export async function revokeAllStaffRefreshTokens(userId) {
    await graph.mutation(
        updateQl(STAFF_REFRESH_TOKEN_TYPE, {
            set: { revoked_at: moment().toISOString() },
            where: { user_id: { _eq: userId }, revoked_at: { _is_null: true } }
        })
    );
}

export { graph as staffRefreshTokenGraph };
