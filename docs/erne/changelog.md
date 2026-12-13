<!-- ERNE Audit | Generated: 2026-12-13T08:00:00Z | Code: main @ bc6158e | Source hash: ecgn0l | Confidence: high -->

# Changelog: last 2 weeks on `main` (2026-11-29 to 2026-12-13)

49 commits on `main` (30 excluding merges), from 2 authors: Brodie P and Claude. Merge commits are omitted below.
Releases: **1.0.16**, **1.0.17**, **1.0.18**.

## 2026-12-12

| Commit | Message |
|---|---|
| `8d8c3d9` | fix(feedback): remove the shake listener on cleanup |
| `812114c` | fix: stop token refresh resetting the app and keep share codes on list edit |
| `e747f30` | fix(auth): explain when the built-in email sender refuses an address |
| `6181e14` | fix(auth): show a plain message when Supabase Auth fails server-side |

## 2026-12-11

| Commit | Message |
|---|---|
| `13ac9b0` | feat(whats-new): announce list sharing, and let OTA updates add entries |
| `466b20a` | feat(lists): name the person sharing in the shared list message |
| `20cea00` | feat(lists): share a list's code outside the app, with the tester invite link |
| `35b54ba` | fix(items): photo uploads work again without a permission prompt |
| `2721d61` | fix(theme): keep falling shapes fully native so they stop jumping |
| `b67716f` | feat(appearance): make animations a sub-setting of seasonal themes |
| `f4f4913` | fix(theme): stop falling snowflakes jumping sideways |
| `3205a4b` | feat(profile): move settings buttons into a Settings grid |
| `e7679c4` | feat(theme): Appearance settings for light/dark, seasonal themes and animations |
| `d538052` | chore(release): 1.0.18 |
| `fb9f97e` | fix(auth): stop pushes to this phone when a password reset is cancelled |
| `52fdc88` | feat(notifications): push notifications when the app is closed |
| `e62bba5` | refactor(auth): drop the reset-code fallback, link only |
| `a380008` | feat(auth): password reset email link opens the app |
| `5de79c9` | feat(auth): working password reset with an emailed code |

## 2026-12-10

| Commit | Message |
|---|---|
| `b141dcc` | chore(release): 1.0.17 |
| `7fb5b85` | feat(theme): seasonal decorations and a Figma theme plugin |
| `ad2ef7a` | feat(updates): over-the-air updates with EAS Update |
| `40785f1` | feat(theme): seasonal themes that switch automatically by date |
| `f72b10e` | refactor(theme): move hardcoded colors into the theme palette |
| `71f1742` | docs(ci): signing key and Play access are set up on EAS |
| `3e84808` | fix: provide safe-area insets at the app root (v1.0.16) |
| `cc07551` | fix(ci): confirm Edge Function deploy non-interactively |
| `2dbf928` | fix(ci): point Supabase CLI at the live project and fail on a failed dry run |
| `ec740a1` | chore(release): set 1.0.15 release date |
| `c22b9bd` | chore: merge main (PostHog setup) into account-settings |
| `8442efe` | feat: v1.0.15 security lock-down, usernames, What's New and CI/CD |

## Themes of the fortnight

- **Theming:**
  - palette moved to `tokens.json`
  - seasonal themes by date, with decorations
  - a Figma plugin
  - Appearance settings: light/dark/system, seasonal on/off, animations
- **Auth:**
  - password reset by email link into the app (`giftlistapp://reset-password`), with a recovery navigator
  - clearer Auth error messages
  - token refresh no longer resets the app
- **Notifications:** push while the app is closed, sent from Postgres via Expo (migration 011).
- **Distribution:**
  - OTA updates through EAS Update (`ota-update.yml`)
  - sharing a list code through the system share sheet with a tester invite link

## Most-touched files (non-merge commits)

| File | Commits |
|---|---|
| `src/constants/releaseNotes.ts` | 8 |
| `src/navigation/AppNavigator.tsx` | 7 |
| `src/hooks/useAuth.ts` | 7 |
| `src/services/AuthService.ts` | 6 |
| `docs/theme/ThemeContext.md` | 6 |
| `app.json` | 6 |
| `src/theme/decor/SeasonalEffect.tsx` | 5 |
| `src/theme/ThemeContext.tsx` | 5 |
| `src/services/AuthService.test.ts` | 5 |
| `src/hooks/__tests__/useAuth.test.tsx` | 5 |
