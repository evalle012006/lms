import { clientApiHandler } from '@/services/client-api-handler';

export default clientApiHandler({
    post: logAppError
});

const MAX_FIELD_LENGTH = 2000;

// Lets the client app report crashes and unexpected errors so they show up in
// the server logs (search for [MOBILE_APP_ERROR]). Requires a signed-in client,
// so random callers can't flood the logs, and every field is length-capped.
// Never stores anything in the database. For richer reporting, a hosted service
// such as Sentry can replace this later.
async function logAppError(req, res) {
    const { clientId } = req.auth;
    const body = req.body || {};

    const clip = (v) => (typeof v === 'string' ? v.slice(0, MAX_FIELD_LENGTH) : undefined);

    console.error('[MOBILE_APP_ERROR]', JSON.stringify({
        clientId,
        at: new Date().toISOString(),
        message: clip(body.message),
        stack: clip(body.stack),
        screen: clip(body.screen),
        appVersion: clip(body.appVersion),
        platform: clip(body.platform),
        osVersion: clip(body.osVersion),
        device: clip(body.device),
        fatal: !!body.fatal,
    }));

    return res.status(200).json({ success: true });
}
