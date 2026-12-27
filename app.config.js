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

// E2E=1 makes a build for the automated UI tests (.maestro/, scripts/e2e/,
// .github/workflows/e2e-android.yml). It runs exactly the code it was built
// from (no over-the-air updates replacing it) and skips Firebase, which an
// emulator test doesn't need.
const isE2E = process.env.E2E === '1';

const googleServicesFile = isE2E
  ? undefined
  : process.env.GOOGLE_SERVICES_JSON ||
    (fs.existsSync(localGoogleServices) ? './google-services.json' : undefined);

// Tappable invite links (https://gifttrack.app/<code>, see
// src/services/InviteLinks.ts) need the host baked into the build as a
// verified Android App Link; a new host needs a new store build. The site
// (public/) serves /.well-known/assetlinks.json there, which Android checks when
// the app is installed or updated. Whether the app makes and reads invite
// links is the `invite-links` PostHog flag. EXPO_PUBLIC_INVITE_LINK_HOST
// overrides the host (e.g. for a staging domain).
const inviteLinkHost =
  process.env.EXPO_PUBLIC_INVITE_LINK_HOST?.trim().toLowerCase() || 'gifttrack.app';
const inviteLinkFilters = inviteLinkHost
  ? [
      {
        action: 'VIEW',
        autoVerify: true,
        data: [
          // gifttrack.app/ABC1234. Upper case only, so pages such as /account
          // stay in the browser. Android 12 and later; older versions skip
          // this line and open only the longer links below, shared before.
          { scheme: 'https', host: inviteLinkHost, pathAdvancedPattern: '/[A-Z0-9]{7}' },
          { scheme: 'https', host: inviteLinkHost, pathPrefix: '/list/' },
          { scheme: 'https', host: inviteLinkHost, pathPrefix: '/join/' },
        ],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ]
  : [];

module.exports = {
  ...app.expo,
  ...(isE2E ? { updates: { ...app.expo.updates, enabled: false } } : {}),
  android: {
    ...app.expo.android,
    ...(googleServicesFile ? { googleServicesFile } : {}),
    intentFilters: [...(app.expo.android.intentFilters ?? []), ...inviteLinkFilters],
  },
  extra: {
    ...app.expo.extra,
    posthogProjectToken: process.env.EXPO_PUBLIC_POSTHOG_KEY,
    posthogHost: process.env.EXPO_PUBLIC_POSTHOG_HOST,
    inviteLinkHost,
  },
};
