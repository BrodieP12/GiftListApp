<!-- ERNE Audit | Generated: 2026-12-13T08:00:00Z | Code: main @ bc6158e | Source hash: ecgn0l | Confidence: high -->

# Setup

## Prerequisites

| Tool | Notes |
|---|---|
| Node.js | CI uses Node 22 |
| npm | `package-lock.json` is committed. Use `npm ci` |
| Android Studio + SDK / emulator | The app is a dev-client build (`expo-dev-client`), so Expo Go won't load the native modules |
| JDK 17 | For `expo run:android` / Gradle |
| EAS CLI | `>= 18.5.0` (`eas.json`) |
| Supabase CLI | Only for migrations and Edge Functions (`supabase/`) |
| Xcode | Only for iOS. CI and release are Android-only today |

## Install

```powershell
npm ci
```

## Environment variables

Copy `.env.example` to `.env` and fill it in. `.env` is git-ignored.

| Variable | Used by | Required |
|---|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | `src/api/supabase.ts` | **yes**. The app can't start without it |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | `src/api/supabase.ts` | **yes** |
| `EXPO_PUBLIC_POSTHOG_KEY` | `src/config/posthog.ts` | no. If missing, `posthog` is `null`, analytics are skipped and feature flags never resolve to true, so notifications stay off |
| `EXPO_PUBLIC_POSTHOG_HOST` | `src/config/posthog.ts` | no |
| `EXPO_PUBLIC_SENTRY_DSN` | `src/services/sentry.ts` | no. Sentry is skipped when unset |
| `POSTHOG_PROJECT_TOKEN`, `POSTHOG_HOST` | legacy `functions/` (Firebase) | no |
| `GOOGLE_SERVICES_JSON` (EAS file variable) | `app.config.js` | only for Android push (FCM). Locally you can drop `google-services.json` next to `app.config.js` instead. Without it the app builds and runs but can't receive pushes. The file is git-ignored |

Edge Function secrets are set with `supabase secrets set`, never in `.env`:
- `GEMINI_API_KEY` (tried first) and `GROQ_API_KEY` (fallback when Gemini fails); either alone works. Optional: `GEMINI_MODEL`, `GROQ_TEXT_MODEL`, `GROQ_VISION_MODEL` change the models without a deploy
- `TAVILY_API_KEY`
- `SIGHTENGINE_API_USER`
- `SIGHTENGINE_API_SECRET`

`EXPO_PUBLIC_*` values are compiled into the JS bundle. Never put a secret in one.

To test password-reset links, `giftlistapp://reset-password` must be listed under Supabase → Authentication → URL
Configuration → Redirect URLs.

## Run

```powershell
npx expo run:android
```

```powershell
npx expo start
```

```powershell
npm test
```

| Script | Command |
|---|---|
| `npm start` | `expo start` (Metro for an installed dev client) |
| `npm run android` | `expo run:android` (build and install the dev client) |
| `npm run ios` | `expo run:ios` |
| `npm test` | `jest` (`jest-expo` preset, config in `package.json`, setup `jest.setup.js`) |

If Metro misbehaves, clear its cache with `npx expo start --clear`.

## Builds and updates (EAS)

| Profile | Channel | Distribution |
|---|---|---|
| `development` | development | internal, dev client |
| `preview` | preview | internal |
| `production` | production | store. `eas submit` goes to the Play **internal** track |

From `app.json`:
- App version `1.0.18`, Android `versionCode` 19, package `com.brodiepasker.giftlistapp`, URL scheme `giftlistapp`.
- OTA updates: `runtimeVersion.policy: appVersion` and `updates.checkAutomatically: ON_LOAD`. An OTA update reaches
  only store builds with the same `version`. Anything that changes native code needs a store release.

## CI/CD

| Workflow | Trigger | Does |
|---|---|---|
| `release-android.yml` | tag `v*.*.*` or manual | EAS build + submit |
| `supabase-deploy.yml` | push to `main` touching `supabase/migrations`, `supabase/functions` or `config.toml`, or manual | deploys migrations and Edge Functions |
| `ota-update.yml` | manual only (Actions tab, on main) | checks, then database, then `eas update`. The database goes first so new JS never meets an old schema |

Full details are in [`docs/CI_CD.md`](../CI_CD.md). There is no PR workflow running lint, typecheck or tests.

## Backend

- Migrations live in `supabase/migrations/` (001–011). Rollback scripts exist for 008, 010 and 011
  (`supabase/rollbacks/`). `009` is parked in `supabase/later/`.
- SQL tests for push notifications live in `supabase/tests/push_notifications/` (`run.sh`).
- The password-reset email template is `supabase/templates/recovery.html`.
- Edge Functions live in `supabase/functions/`. Shared helpers are in `_shared/`.

## Other docs

The `docs/` folder holds the hand-written docs:
- `api/`, `components/`, `hooks/`, `navigation/`, `screens/`, `services/`, `theme/` (including the Figma
  workflow), `types/`
- `PUSH_NOTIFICATIONS.md`, `CI_CD.md`, `PLAN.md`, `SPRINT_PLAN.md`

These `docs/erne/` files are generated from an `erne audit` scan plus a read of the code. When the two disagree,
prefer the hand-written docs and the code.
