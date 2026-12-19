import { timingSafeEqual } from 'crypto';
import { errorHandler } from './error-handler';
import { jwtMiddleware } from './jwt-middleware';
import { loadAuthUser, isAllowed } from './auth-access';
import { findScopeViolation } from '@/lib/api/access-scope';

export { apiHandler };

/**
 * apiHandler(handler, options?)
 *
 * 1. Login: a valid staff JWT, and the user must still exist and be active (re-read from the DB, cached ~30s, so a
 *    deactivated user loses access within seconds instead of at token expiry).
 * 2. Role (optional): `options.access`
 *      'admin'  -> root / administrator / support  (isAdminLevel)
 *      'root'   -> root only                        (isSystemAdmin)
 *      ['branch_manager', ...] -> those role shortCodes (admin-level users always pass)
 *      (user) => boolean       -> custom rule
 *    `options.methods` limits the role check to some HTTP methods (e.g. ['post'] keeps GET open).
 * 3. Scope: for non-admin users, branch / area / region / division / group / client / loan / loId values sent in the
 *    query string or JSON body must belong to the user's own scope (lib/api/access-scope.js).
 *    `options.roles` is like `access` but soft: ROLE_RULES_MODE = log (default) | enforce | off.
 *    `options.scope: false` opts a route out (e.g. a transfer that legitimately names another branch).
 *    API_SCOPE_MODE = 'enforce' | 'log' (default) | 'off'. 'log' only prints "[scope] ..." warnings so you can watch
 *    staging for false positives before switching to 'enforce'.
 * 4. Webhook key (Hasura cron): `x-webhook-api-key` replaces the login ONLY on /api/v2/cronjobs/* (plus any prefix
 *    listed in WEBHOOK_API_PATHS, comma separated). On any other route the key is refused, not trusted.
 *
 * The verified caller is available to handlers as `req.user`.
 */

const WEBHOOK_PREFIXES = () => [
    '/api/v2/cronjobs/',
    ...String(process.env.WEBHOOK_API_PATHS || '').split(',').map((p) => p.trim()).filter(Boolean),
];

function keyMatches(provided, expected) {
    if (typeof provided !== 'string' || typeof expected !== 'string') return false;
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
}

// Routes that legitimately name a branch/client outside the caller's scope.
const SCOPE_EXEMPT = [/\/transfer-client\//];

export const roleRulesMode = () => (process.env.ROLE_RULES_MODE || 'log').toLowerCase();
export const scopeMode = () => (process.env.API_SCOPE_MODE || 'log').toLowerCase();

const apiHandler = (handler, options = {}) => async (req, res) => {
    try {
        const method = req.method.toLowerCase();
        const path = (req.url || '').split('?')[0];

        if (!handler[method]) {
            return res.status(405).end(`Method ${req.method} Not Allowed`);
        }

        const providedKey = req.headers['x-webhook-api-key'];
        const isWebhookCall = !!process.env.WEBHOOK_API_KEY && keyMatches(providedKey, process.env.WEBHOOK_API_KEY);

        if (isWebhookCall) {
            if (!WEBHOOK_PREFIXES().some((p) => path.startsWith(p))) {
                console.warn(`[webhook-key] refused on ${path} — only cron routes accept it (set WEBHOOK_API_PATHS to allow more)`);
                return res.status(403).json({ success: false, error: true, message: 'This key cannot be used on this route.' });
            }
        } else {
            await jwtMiddleware(req, res);

            // public paths (authenticate) have no token: nothing more to check
            if (req.auth?.sub) {
                const user = await loadAuthUser(req.auth.sub);
                if (!user) return res.status(401).json({ success: false, error: true, message: 'Session is no longer valid. Please sign in again.' });
                req.user = user;

                const methods = options.methods?.map((m) => m.toLowerCase());
                if (options.access && (!methods || methods.includes(method)) && !isAllowed(user, options.access)) {
                    return res.status(403).json({ success: false, error: true, message: 'You do not have access to this action.' });
                }

                // `roles`: same shape as `access`, but governed by ROLE_RULES_MODE (log | enforce | off, default log) so a new
                // rule can be watched on staging before it blocks anyone. `access` (above) always enforces.
                if (options.roles && roleRulesMode() !== 'off' && (!methods || methods.includes(method)) && !isAllowed(user, options.roles)) {
                    const rm = roleRulesMode();
                    console.warn(`[role] ${rm === 'enforce' ? 'BLOCKED' : 'would block'} user=${user._id} role=${user.role?.shortCode} ${req.method} ${path}`);
                    if (rm === 'enforce') {
                        return res.status(403).json({ success: false, error: true, message: 'You do not have access to this action.' });
                    }
                }

                const mode = scopeMode();
                if (mode !== 'off' && options.scope !== false && !SCOPE_EXEMPT.some((rx) => rx.test(path))) {
                    const violation = await findScopeViolation(user, req);
                    if (violation) {
                        console.warn(`[scope] ${mode === 'enforce' ? 'BLOCKED' : 'would block'} user=${user._id} ${req.method} ${path} ${violation.param}=${violation.value}`);
                        if (mode === 'enforce') {
                            return res.status(403).json({ success: false, error: true, message: 'That record is outside your branch scope.' });
                        }
                    }
                }
            }
        }

        return await handler[method](req, res);
    } catch (err) {
        err.requestUrl = req.url;
        errorHandler(err, res);
    }
}
