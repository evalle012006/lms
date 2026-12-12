// Server-side enforcement of the forced password change for mobile clients.
//
// A staff-generated password (activation or reset) is marked
// client_accounts.password_is_temporary = true. Staff, and possibly others at
// the branch, know it, so it must be replaced before the session can do
// anything else. This used to be enforced only by the app's navigation, which
// a modified client (or simply killing the app on the change screen) skipped.
//
// How it works:
//  - Every access token issued while the account's password is temporary
//    carries `pwc: true` (login-password, verify-otp, refresh).
//  - clientJwtMiddleware re-checks the account row for any token with that
//    claim (so a token minted before the change stops being restricted the
//    moment set-password succeeds) and rejects every route except the ones
//    below with 403 PASSWORD_CHANGE_REQUIRED.
//  - Tokens without the claim cost no extra query.

export const PASSWORD_CHANGE_REQUIRED_CODE = 'PASSWORD_CHANGE_REQUIRED';

// Routes a client may call while a password change is pending. Unauthenticated
// routes (refresh, logout, config, ...) never reach the middleware at all.
export const PASSWORD_CHANGE_ALLOWED_PATHS = [
    '/api/mobile/auth/set-password',
];

export function requiresPasswordChange(account) {
    return account?.password_is_temporary === true;
}

export function buildClientTokenPayload(account, { mustChangePassword = false } = {}) {
    return {
        typ: 'client',
        clientAccountId: account._id,
        clientId: account.client_id,
        ...(mustChangePassword ? { pwc: true } : {}),
    };
}

export function isPasswordChangeAllowedPath(url) {
    const path = String(url || '').split('?')[0].replace(/\/+$/, '');
    return PASSWORD_CHANGE_ALLOWED_PATHS.includes(path);
}
