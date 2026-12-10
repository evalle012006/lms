import { errorHandler } from './error-handler';

// For the staff mobile auth endpoints, which are called before a token exists
// (login) or with an expired one (refresh, logout). They authenticate with the
// password or the refresh token in the body instead of a JWT.
export const staffMobileAuthHandler = (handler) => async (req, res) => {
    try {
        const method = req.method.toLowerCase();
        if (!handler[method]) {
            return res.status(405).end(`Method ${req.method} Not Allowed`);
        }
        return await handler[method](req, res);
    } catch (err) {
        err.requestUrl = req.url;
        errorHandler(err, res);
    }
};
