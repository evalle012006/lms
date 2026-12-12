// Staff app passkeys (mobile migration 011). WebAuthn checked by @simplewebauthn/server,
// the same library as the web's biometric login.
//
// Env:
//   NEXT_PUBLIC_WEBAUTHN_RP_ID   the LMS domain (already used by the web), e.g. lmsv2.example.com
//   NEXT_PUBLIC_WEBAUTHN_ORIGIN  the web origin (already used by the web)
//   STAFF_APP_ANDROID_ORIGINS    comma list of android:apk-key-hash:<base64url sha256 of the signing cert>
//                                (each APK signing key: debug, upload, Play app signing)
//   STAFF_APP_ANDROID_PACKAGE    Android package name, for /.well-known/assetlinks.json
//   STAFF_APP_ANDROID_SHA256     comma list of signing cert SHA-256 fingerprints (AA:BB:..), for assetlinks
//   STAFF_APP_IOS_APP_IDS        comma list of TEAMID.bundle.id, for apple-app-site-association
export const rpID = () => process.env.NEXT_PUBLIC_WEBAUTHN_RP_ID || 'localhost';

const list = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);

/** Web origin plus the app's Android origins (iOS passkeys use the https origin). */
export const expectedOrigins = () => [
    process.env.NEXT_PUBLIC_WEBAUTHN_ORIGIN || 'http://localhost:3000',
    ...list(process.env.STAFF_APP_ANDROID_ORIGINS),
];

export const CHALLENGE_TTL = '5m';

export function assetLinks() {
    const pkg = process.env.STAFF_APP_ANDROID_PACKAGE;
    const fps = list(process.env.STAFF_APP_ANDROID_SHA256);
    if (!pkg || !fps.length) return [];
    return [{
        relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
        target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: fps },
    }];
}

export function appleAppSite() {
    return { webcredentials: { apps: list(process.env.STAFF_APP_IOS_APP_IDS) } };
}

/** Who may sign in with a passkey: same account rules as the password login. */
export function passkeyLoginBlock(user, now = Date.now()) {
    if (!user) return 'This passkey is not linked to an account. Sign in with your password.';
    if (user.status !== 'active') return 'Your account is not active. Sign in with your password or contact your administrator.';
    if (user.lockedUntil && new Date(user.lockedUntil).getTime() > now) return 'Account locked. Try again later.';
    if (user.mustChangePassword) return 'Please sign in with your password first: it must be changed.';
    return null;
}

export const b64urlToBytes = (s) => new Uint8Array(Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
