# Releasing with GitHub Actions

Two workflows in `.github/workflows/`:

| Workflow | Runs when | Does |
|---|---|---|
| `release-android.yml` | you push a tag like `v1.0.15` (or run it by hand) | type check + tests → Supabase deploy → EAS builds, signs and submits the app to Play's **internal testing** track |
| `supabase-deploy.yml` | `supabase/` changes on `main`, by hand, or as step 2 of a release | lists the migrations it will run, applies them and deploys Edge Functions |

Both run in the GitHub `production` environment, which holds the secrets.
It has no required reviewers, so runs go straight through. To make every run
wait for your OK, add yourself under repo → Settings → Environments →
production → *Required reviewers*.

## Releasing

1. In `app.json`, bump `version` and add 1 to `android.versionCode` (Play
   rejects a build number it has seen). Add the release's entry at the top of
   `src/constants/releaseNotes.ts` (a test fails if you forget).
2. Merge to `main`, then tag and push:
   ```bash
   git tag v1.0.15
   git push origin v1.0.15
   ```
3. The run's page on GitHub (Actions tab) shows each step; the Supabase step
   lists any migrations it ran.
4. Follow the build on expo.dev. When it finishes, EAS uploads it to Play's
   internal track. Promote it to production in the Play Console when ready.
5. Only after it's live on Play, raise `minimum_version` in `app_config` if the
   update should be required.

Migrations that must wait (like `009`) stay in `supabase/later/` until their
condition is met; only `supabase/migrations/` is applied.

## One-time setup

### GitHub — done
`production` environment with secrets `EXPO_TOKEN`, `SUPABASE_ACCESS_TOKEN`,
`SUPABASE_DB_PASSWORD` and `SUPABASE_PROJECT_REF`.

### Supabase — done 2026-12-10
The live database's migration checklist
(`supabase_migrations.schema_migrations`) records 001–008 and 010 as applied,
so the workflow only runs migration files added after that. If the workflow
ever stops saying the checklist doesn't list 001-007, check that table.

Retired Edge Functions (portal-auth and 12 others) are left deployed on
purpose. The app no longer calls them; the workflow never deletes functions.

### EAS
- **App settings** — done 2026-12-10: the `.env` values (`EXPO_PUBLIC_*`) plus
  `SENTRY_DISABLE_AUTO_UPLOAD=true` are in EAS's `production` environment.
  Change them on expo.dev → project → Environment variables when `.env` changes.
- **Build number** comes from `android.versionCode` in `app.json`
  (`appVersionSource: local` in `eas.json`).
- **Signing key** — done 2026-12-10: EAS holds `android/app/release.keystore`
  (alias `giftlist-release`, SHA1 `99:16:…`), the upload key Play expects.
  If Play ever rejects an upload as "signed with the wrong key", compare
  expo.dev → project → Credentials → Android with that keystore. Fallback:
  build locally (`cd android && ./gradlew bundleRelease`) and send it with
  `eas submit --platform android --path android/app/build/outputs/bundle/release/app-release.aab`.
- **Play access.** EAS needs a Google service account key to upload to Play:
  in Google Cloud create a service account and a JSON key; in the Play
  Console → Users and permissions, invite that account with release rights
  for GiftList; then expo.dev → project → Credentials → Android → *Google
  Service Account Key* → upload the JSON. Never commit the key. Done
  2026-12-10.
