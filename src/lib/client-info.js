// Which app sent a request. The staff mobile app (aclmsapp) sends these headers on every
// call; the web sends none, so everything here is null for web requests.
//   X-Client-App      aclmsapp
//   X-Client-Version  app version, e.g. 0.1.0
//   X-Device-Name     the phone's name
//   X-Request-Id      one id per save; a resend of the same save reuses it
export function getClientInfo(req) {
    const h = req?.headers ?? {};
    const pick = (k) => {
        const v = h[k];
        return typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null;
    };
    const app = pick('x-client-app');
    if (!app) return null;
    return {
        app,
        version: pick('x-client-version'),
        device: pick('x-device-name'),
        requestId: pick('x-request-id'),
    };
}
