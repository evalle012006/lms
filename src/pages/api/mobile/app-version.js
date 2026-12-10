import { clientApiHandler } from '@/services/client-api-handler';

export default clientApiHandler({
    get: getAppVersion
});

// Read-only, no login needed (the app asks before the client signs in).
// Configured with environment variables so no database change is needed:
//   MOBILE_APP_MIN_VERSION     older versions are told they MUST update
//   MOBILE_APP_LATEST_VERSION  older versions are gently told an update exists
//   MOBILE_APP_ANDROID_URL     where the update can be downloaded (Play Store or APK link)
//   MOBILE_APP_IOS_URL         same, for iPhone
//   MOBILE_APP_UPDATE_MESSAGE  optional text shown on the update screen
// Unset values mean "no requirement", so the app never blocks by accident.
async function getAppVersion(req, res) {
    const platform = req.query.platform === 'ios' ? 'ios' : 'android';

    return res.status(200).json({
        success: true,
        data: {
            minVersion: process.env.MOBILE_APP_MIN_VERSION || null,
            latestVersion: process.env.MOBILE_APP_LATEST_VERSION || null,
            updateUrl: (platform === 'ios' ? process.env.MOBILE_APP_IOS_URL : process.env.MOBILE_APP_ANDROID_URL) || null,
            message: process.env.MOBILE_APP_UPDATE_MESSAGE || null,
        },
    });
}
