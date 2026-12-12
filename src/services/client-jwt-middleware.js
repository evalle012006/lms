// Client-facing auth. Deliberately separate from services/jwt-middleware.js:
// - different secret (CLIENT_JWT_SECRET, not the staff `secret`), so the two
//   token populations can be rotated/revoked independently
// - a `typ: 'client'` claim checked explicitly, so a staff token can never be
//   replayed against a mobile route (and vice versa) even if secrets were
//   ever accidentally shared
//
// Every mobile route handler MUST read the client id from req.auth.clientId
// (set here after verification) — never from req.query/req.body. See
// get-payment-history.js in the staff API for the pattern this is guarding against:
// it trusts a caller-supplied loanId with no ownership check. That is fine for
// a staff-only UI; it is a full cross-client data leak on a public app.

import getConfig from 'next/config';

import { GraphProvider } from '@/lib/graph/graph.provider';
import { createGraphType, queryQl } from '@/lib/graph/graph.util';
import {
    PASSWORD_CHANGE_REQUIRED_CODE,
    isPasswordChangeAllowedPath,
    requiresPasswordChange,
} from '@/lib/client-password-change';

const jwt = require('jsonwebtoken');

const { serverRuntimeConfig } = getConfig();
const graph = new GraphProvider();

const PASSWORD_STATE_TYPE = createGraphType('client_accounts', `
  _id password_is_temporary
`)('client_accounts');

export { clientJwtMiddleware };

async function clientJwtMiddleware(req, res) {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length)
        : null;

    if (!token) {
        res.status(401).json({ success: false, message: 'Missing bearer token' });
        return false;
    }

    let payload;
    try {
        payload = jwt.verify(token, serverRuntimeConfig.clientSecret, { algorithms: ['HS256'] });

        if (payload.typ !== 'client' || !payload.clientAccountId || !payload.clientId) {
            res.status(401).json({ success: false, message: 'Invalid token' });
            return false;
        }

        req.auth = {
            clientAccountId: payload.clientAccountId,
            clientId:        payload.clientId,
        };
    } catch (err) {
        res.status(401).json({ success: false, message: 'Invalid or expired token' });
        return false;
    }

    // Forced password change (see lib/client-password-change.js). Only tokens
    // minted while the password was temporary carry `pwc`; for those, the
    // live account row decides, so a completed change lifts the restriction
    // immediately without needing a new token.
    if (payload.pwc === true) {
        let account;
        try {
            [account] = await graph.query(
                queryQl(PASSWORD_STATE_TYPE, { where: { _id: { _eq: payload.clientAccountId } } })
            ).then(r => r.data?.client_accounts ?? []);
        } catch (err) {
            // Fail closed: we can't tell whether the change is still pending.
            res.status(503).json({ success: false, message: 'Please try again in a moment.' });
            return false;
        }

        if (!account) {
            res.status(401).json({ success: false, message: 'Invalid token' });
            return false;
        }

        if (requiresPasswordChange(account)) {
            req.auth.passwordChangeRequired = true;
            if (!isPasswordChangeAllowedPath(req.url)) {
                res.status(403).json({
                    success: false,
                    code: PASSWORD_CHANGE_REQUIRED_CODE,
                    message: 'Please set a new password to continue.',
                });
                return false;
            }
        }
    }

    return true;
}