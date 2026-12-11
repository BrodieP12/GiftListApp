const fs = require('fs');
const path = require('path');
const app = require('./app.json');

// Android push notifications are delivered through Firebase Cloud Messaging,
// which needs the project's google-services.json in the build. It isn't kept
// in git: EAS builds get it from the GOOGLE_SERVICES_JSON file variable
// (expo.dev → project → Environment variables, "production"), and local
// builds can drop the file next to this one. Without it the app still builds
// and runs; it just can't receive pushes.
const localGoogleServices = path.join(__dirname, 'google-services.json');
const googleServicesFile =
  process.env.GOOGLE_SERVICES_JSON ||
  (fs.existsSync(localGoogleServices) ? './google-services.json' : undefined);

module.exports = {
  ...app.expo,
  android: {
    ...app.expo.android,
    ...(googleServicesFile ? { googleServicesFile } : {}),
  },
  extra: {
    ...app.expo.extra,
    posthogProjectToken: process.env.EXPO_PUBLIC_POSTHOG_KEY,
    posthogHost: process.env.EXPO_PUBLIC_POSTHOG_HOST,
  },
};
