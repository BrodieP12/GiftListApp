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

// Tappable invite links (https://<host>/list/<code>, see src/services/InviteLinks.ts)
// need the host baked into the build as a verified Android App Link. Set
// EXPO_PUBLIC_INVITE_LINK_HOST (e.g. "giftlist.app") in the EAS environment
// before building, and serve /.well-known/assetlinks.json on that host for
// this package and the Play app-signing certificate. Unset: no App Link, and
// the app neither makes nor reads https invite links.
const inviteLinkHost = process.env.EXPO_PUBLIC_INVITE_LINK_HOST?.trim().toLowerCase();
const inviteLinkFilters = inviteLinkHost
  ? [
      {
        action: 'VIEW',
        autoVerify: true,
        data: [
          { scheme: 'https', host: inviteLinkHost, pathPrefix: '/list/' },
          { scheme: 'https', host: inviteLinkHost, pathPrefix: '/join/' },
        ],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ]
  : [];

module.exports = {
  ...app.expo,
  android: {
    ...app.expo.android,
    ...(googleServicesFile ? { googleServicesFile } : {}),
    intentFilters: [...(app.expo.android.intentFilters ?? []), ...inviteLinkFilters],
  },
  extra: {
    ...app.expo.extra,
    posthogProjectToken: process.env.EXPO_PUBLIC_POSTHOG_KEY,
    posthogHost: process.env.EXPO_PUBLIC_POSTHOG_HOST,
  },
};
