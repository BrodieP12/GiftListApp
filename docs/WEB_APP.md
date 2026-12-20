# The web version (iPhone without the App Store)

GiftList also runs in a web browser, built from the same code as the
Android app. iPhone users open **https://app.gifttrack.app** in Safari and
add it to their home screen, where it gets its own icon and opens full
screen like an app. This needs no Apple Developer account.

## How iPhone users install it

1. Open https://app.gifttrack.app in **Safari** (other iPhone browsers can't
   install web apps on older iOS versions).
2. Tap the **Share** button, then **Add to Home Screen**, then **Add**.
3. Open GiftList from the new home-screen icon. They sign in once; the
   home-screen app keeps its own sign-in, separate from Safari's.
4. Allow notifications when GiftList asks (or Settings › Notifications).
   iPhone only sends notifications to the home-screen app, not to Safari.

On Android and computers, Chrome and Edge offer **Install app** in their menu
(or the address bar).

## Hosting

| | |
|---|---|
| Host | Cloudflare Pages, project `giftlist-web` |
| Address | https://app.gifttrack.app (also https://giftlist-web.pages.dev) |
| DNS | `app` CNAME → `giftlist-web.pages.dev` in the gifttrack.app zone, proxied |
| Deploys | `.github/workflows/deploy-web.yml`, run by hand |

The website and invite pages at https://gifttrack.app are a separate Pages
project (`gifttrack`, files in `web/`). The same workflow deploys them,
after the app. Their home page and invite page offer the web version:

- **iPhone and computers:** an invite link (`gifttrack.app/list/CODE`) shows
  the code and **Open GiftList in your browser**, which goes to
  `app.gifttrack.app/list/CODE`.
- **Android:** the app comes first, with the browser version as a second
  choice.

Pages serves `index.html` for any path that isn't a file, because the build
has no `404.html`, so addresses such as `/reset-password` and `/list/CODE`
open the app.

### Invite links in the web version

When the web version opens at `/list/CODE` or `/join/CODE`
(`src/services/InviteLinks.ts`), it:

1. Takes the code out of the address bar at once and keeps it in the
   browser for up to 7 days.
2. Waits for the person to sign in or create an account, even if they
   confirm their email in a new tab.
3. Opens **Join List** with the code filled in. Joining is still their tap.

Like on phones, this only happens while the `invite-links` PostHog flag is
on.

## Deploying

1. Merge to `main`.
2. GitHub → **Actions** → **Deploy web app** → **Run workflow** on `main`.
   This deploys the app to app.gifttrack.app, then `web/` to gifttrack.app
   (without `web/README.md`).

The workflow runs the type check and tests, pulls the app's settings from
EAS's **production** environment (`eas env:pull`, the same Supabase, PostHog
and Sentry values the store build uses, so feature flags match), builds with
`npx expo export --platform web`, moves `dist/assets/node_modules/` to
`dist/assets/vendor/` with `scripts/fix-web-assets.mjs` (Cloudflare Pages
never uploads a `node_modules` folder, and the icon fonts are in it) and
uploads `dist/` with Wrangler. It takes
a few minutes. A deploy can be rolled back in the Cloudflare dashboard:
Workers & Pages → giftlist-web → Deployments → an older one → Rollback.

An OTA update (`eas update`) does **not** update the web version, and a web
deploy doesn't touch phones. Run both when a change should reach everyone.

### One-time setup

GitHub → Settings → Secrets and variables → Actions → **New repository
secret**:

- `CLOUDFLARE_API_TOKEN`: Cloudflare dashboard → My Profile → API Tokens →
  Create Token → Custom token, permission **Account › Cloudflare Pages ›
  Edit**, limited to your account.
- `CLOUDFLARE_ACCOUNT_ID`: shown on the Cloudflare dashboard's Workers &
  Pages page.

`EXPO_TOKEN` is already there for OTA updates.

Supabase → Authentication → URL Configuration → **Redirect URLs**: add
`https://app.gifttrack.app/reset-password`. Without it, password-reset emails
sent from the web version link to the Site URL instead.

## Building and running it yourself

```sh
npx expo start --web          # development, with reload
npx expo export --platform web  # production build into dist/
node scripts/fix-web-assets.mjs # needed before deploying it to Cloudflare Pages
npx serve dist --single       # serve that build on http://localhost:3000
```

Both read `.env.local` like the phone builds; `eas env:pull --environment
production` writes one.

## What's in `public/`

`npx expo export` uses `public/index.html` as the page and copies the rest of
`public/` beside it:

- `index.html`: the page, with the home-screen tags (manifest, icon, name,
  status bar, theme colour) and a dark background so dark mode doesn't flash
  white while loading.
- `manifest.webmanifest`: the install name, icons and full-screen mode.
- `icons/`, `favicon.png`: made from `assets/icon.png` by
  `python3 scripts/make-web-icons.py`. Run it again after changing the icon.
- `_headers`: Cloudflare Pages response headers (security headers; long
  caching for the hashed bundles).
- `push-sw.js`: the service worker that shows push notifications and handles
  taps on them. It caches nothing.

None of `public/` goes into the phone apps or OTA updates.

## How the web version differs

Code picks a web file over the phone one when it exists (`X.web.tsx` beside
`X.tsx`), or checks `Platform.OS === 'web'`.

| Feature | On the web |
|---|---|
| Pop-ups (`Alert.alert`) | Drawn by the app: `src/services/webAlert.ts`, `WebAlertHost.tsx` |
| Date pickers | The browser's own date field: `DatePicker.web.tsx` |
| Delete a list | A bin button on computers (no swipe with a mouse) |
| Add to calendar | Downloads an `.ics` file: `src/services/calendarFile.ts` |
| Password reset links | Open `/reset-password` on the web address |
| Invite links | Open `/list/CODE` on the web address, kept through sign-in (see above) |
| Photos from a pasted link | Downloaded by the `link-photo` Edge Function (browsers can't read most stores' photos), then resized and moderated like a picked photo |
| Shake to send feedback | Off; use Profile → Send Feedback |
| Share to GiftList from other apps | Not available |
| Push notifications | Web push: `WebPushService.ts`, `public/push-sw.js`, see `PUSH_NOTIFICATIONS.md` |
| Notification buttons (Accept, Reply) | Not available; a tap opens the screen |
| What's New | Leaves out highlights wrapped in `phone(…)` in `releaseNotes.ts` |
| In-app updates | Not needed: reloading gets the latest deploy |

When adding a feature that uses a native module, check it in the browser
(`npx expo start --web`); a module with no web support usually crashes the
whole app at launch.
