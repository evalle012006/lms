import { useRef, useState, useEffect } from 'react';
import { userService } from '@/services/user-service';
import { useRouter } from 'next/router';
import { useSelector, useDispatch } from 'react-redux';
import { setUser } from '@/redux/actions/userActions';
import { MenuItems, isItemVisibleForRole } from '@/components/Nav';
import { isAdminLevel, isSystemAdmin } from '@/lib/roles';

// ── Page-level role check ────────────────────────────────────────────────────────────────────────────────
// The sidebar (Nav.js MenuItems) is the single source of truth for who may open which page. A logged-in user who
// opens a page their role cannot see (typed URL, old bookmark) is sent back to the dashboard. This is a UX guard
// only: the API enforces the same rules server-side (services/api-handler.js `access`).
const menuEntries = [];
for (const item of MenuItems) {
    if (item.url && !item.url.startsWith('#')) menuEntries.push({ item, parentRoles: null });
    for (const sub of item.subMenuItems || []) {
        if (sub.url && !sub.url.startsWith('#')) menuEntries.push({ item: sub, parentRoles: item.roles });
    }
}
const menuPath = (u) => u.split('?')[0].replace(/\/$/, '') || '/';

// pathname is Next's page template, e.g. '/clients/[uuid]'. Only exact menu pages and their single-segment
// detail pages ('<menu url>/[param]') are judged; any other page is left to the API.
export function canOpenRoute(pathname, user) {
    if (!user || !pathname) return true;
    const page = pathname.replace(/\/$/, '') || '/';
    if (page === '/') return true;

    const matches = menuEntries.filter(({ item }) => {
        const p = menuPath(item.url);
        if (p === '/') return false;
        return page === p || (page.startsWith(p + '/') && /^\/\[[^/\]]+\]$/.test(page.slice(p.length)));
    });
    if (!matches.length) return true;

    const userRoot = isSystemAdmin(user) ? 'root' : (isAdminLevel(user) ? 'admin' : false);
    const shortCode = user?.role?.shortCode ?? user?.shortCode;
    return matches.some(({ item, parentRoles }) => {
        if (userRoot) return !(item.rootOnly && userRoot !== 'root');
        return isItemVisibleForRole(item, shortCode, false, true, parentRoles);
    });
}

export { RouteGuard };

function RouteGuard({ children }) {
    const dispatch  = useDispatch();
    const userState = useSelector(state => state.user.data);
    const mounted   = useRef(false);
    const router    = useRouter();
    const [authorized, setAuthorized] = useState(false);
    const { redirect } = router.query;

    useEffect(() => {
        mounted.current = true;

        function authCheck(url) {
            const publicPaths    = process.env.NEXT_PUBLIC_PATHS.split(',');
            const path           = url.split('?')[0];
            const publicPrefixes = ['/apply/', '/biometric-verify/'];

            const isPublicPath = publicPaths.includes(path) ||
                publicPrefixes.some(prefix => path.startsWith(prefix));

            // Unwrap userService value shape:
            // After login  → { success, user: { _id, root, biometricCredentialId, ... } }
            // After reload  → plain user object from localStorage
            let rawUser = userService.userValue;
            const user = (rawUser && rawUser.hasOwnProperty('user'))
                ? rawUser.user
                : rawUser;

            // FIX: read biometricCredentialId directly from localStorage as source of truth.
            // userService.userValue shape is inconsistent after reload (login wraps in
            // { success, user } but update() merges flat) causing biometricCredentialId
            // to be lost on window.location.reload(). localStorage always has the latest value.
            const getStoredBiometric = () => {
                try {
                    const raw = localStorage.getItem('acuser');
                    if (!raw) return null;
                    const parsed = JSON.parse(raw);
                    // Handle both flat { biometricCredentialId } and nested { user: { biometricCredentialId } }
                    return parsed?.biometricCredentialId
                        || parsed?.user?.biometricCredentialId
                        || null;
                } catch { return null; }
            };

            const biometricCredentialId = userState?.biometricCredentialId
                || user?.biometricCredentialId
                || getStoredBiometric();

            // NEW: same localStorage-fallback pattern as biometric, for the same
            // reason — userService.userValue's shape isn't reliable across a
            // reload, so localStorage is the source of truth here too.
            const getStoredMustChangePassword = () => {
                try {
                    const raw = localStorage.getItem('acuser');
                    if (!raw) return false;
                    const parsed = JSON.parse(raw);
                    return !!(parsed?.mustChangePassword || parsed?.user?.mustChangePassword);
                } catch { return false; }
            };

            // NEW: short-lived override, set by change-password.js immediately
            // after a successful change. Exists because the localStorage/Redux
            // read below has proven timing-sensitive specifically in
            // production (see comment in change-password.js) — this gives a
            // single unambiguous signal to trust instead of racing to get the
            // shape-inconsistent 'acuser' write and this read perfectly
            // ordered. Expires after 10 seconds so it can't become a standing
            // bypass if something else is wrong — this is a bridge across one
            // redirect, not a replacement for the real flag.
            const getRecentPasswordChangeOverride = () => {
                try {
                    const ts = sessionStorage.getItem('mustChangePasswordClearedAt');
                    if (!ts) return false;
                    const isRecent = (Date.now() - Number(ts)) < 10000;
                    if (!isRecent) sessionStorage.removeItem('mustChangePasswordClearedAt');
                    return isRecent;
                } catch { return false; }
            };

            const mustChangePassword = !getRecentPasswordChangeOverride() && !!(
                userState?.mustChangePassword
                || user?.mustChangePassword
                || getStoredMustChangePassword()
            );

            // Paths that bypass the biometric check.
            // FIX: '/change-password' must be included here too, not just in
            // its own bypass list below. Without this, landing on
            // /change-password with no biometric registered would immediately
            // fail THIS check (biometricBypassPaths didn't cover it) and
            // redirect to /biometric-setup — which would then fail the
            // mustChangePassword check (since /biometric-setup isn't in that
            // bypass list) and redirect right back to /change-password. The
            // two pages fought over the redirect and biometric-setup was
            // consistently winning the race, which is why it was the only
            // one ever visible.
            const biometricBypassPaths = ['/biometric-setup', '/change-password', '/logout'];
            const bypassBiometric = biometricBypassPaths.includes(path) || isPublicPath;

            // NEW: paths that bypass the forced password-change check — mirrors
            // biometricBypassPaths above. Must include the change-password page
            // itself, or every check while sitting on that page would immediately
            // redirect back to itself (setAuthorized(false) + router.replace to
            // the same path, on every routeChangeComplete) and the page could
            // never actually render for the user to complete it.
            const mustChangePasswordBypassPaths = ['/change-password', '/logout'];
            const bypassMustChangePassword = mustChangePasswordBypassPaths.includes(path) || isPublicPath;

            if (!user && !isPublicPath) {
                setAuthorized(false);
                // FIX: router.asPath returns template '/laf/[ciCode]' before hydration.
                // window.location.pathname always has the real resolved path.
                const redirectPath = typeof window !== 'undefined'
                    ? window.location.pathname + window.location.search
                    : router.asPath;
                router.push({
                    pathname: '/login',
                    query: { redirect: redirectPath },
                });
            } else if (
                user &&
                mustChangePassword &&
                !user.root &&
                !bypassMustChangePassword
            ) {
                // NEW: forced password change takes priority over the biometric
                // check below — see login.js's handleLoginSuccess for the same
                // ordering decision at the point of login. A user shouldn't be
                // asked to register a fingerprint tied to a temp password
                // they're about to be required to replace.
                setAuthorized(false);
                router.replace('/change-password');
            } else if (
                user &&
                !biometricCredentialId &&
                !user.root &&
                !user.biometricSkipped &&
                !bypassBiometric
            ) {
                // Authenticated but no biometric and not skipped — force setup
                setAuthorized(false);
                router.replace('/biometric-setup');
            } else if (
                user &&
                !isPublicPath &&
                !canOpenRoute(router.pathname, userState && Object.keys(userState).length > 0 ? userState : user)
            ) {
                // Logged in, but this page is not for their role -> back to the dashboard
                setAuthorized(false);
                router.replace('/');
            } else {
                setAuthorized(true);
            }
        }

        function setUserState() {
            if (userService.userValue) {
                const userData = Object.keys(userState).length > 0
                    ? userState
                    : userService.userValue;
                dispatch(setUser(userData));
            }
        }

        mounted.current && authCheck(router.asPath);
        mounted.current && setUserState();

        const hideContent = () => setAuthorized(false);
        router.events.on('routeChangeStart', hideContent);
        router.events.on('routeChangeComplete', authCheck);

        return () => {
            router.events.off('routeChangeStart', hideContent);
            router.events.off('routeChangeComplete', authCheck);
            mounted.current = false;
        };
    }, [userState]);

    return (authorized && children);
}