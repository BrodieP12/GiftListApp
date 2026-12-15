<!-- ERNE Audit | Generated: 2026-12-13T08:00:00Z | Code: main @ bc6158e | Source hash: ecgn0l | Confidence: high -->

# API

> The scanner reported **0 endpoints** because it looks for REST/fetch clients. This app talks to Supabase
> through `@supabase/supabase-js` (`src/api/supabase.ts`). Below is the full surface, taken from
> `src/services/`.

## Client

`src/api/supabase.ts:38`:

```ts
createClient(EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
});
```

`detectSessionInUrl` is off, so the password-reset link is parsed by hand (`PasswordResetLink.parseResetLink`).

## Edge Functions (HTTP POST via `supabase.functions.invoke`)

| Function | Called from | Body | Auth | Server source |
|---|---|---|---|---|
| `extract-product` | `RetailerService.fetchItemMetadata` (`RetailerService.ts:125`) | `{ url }`; returns the product's details and `images` (up to 6 photo links from the page, best first) | handler checks `getUser(req)` | `supabase/functions/extract-product/index.ts` |
| `find-product-listing` | `RetailerService.findProductListing` (`RetailerService.ts:87`) | `{ productName, imageUrl?, imageBase64?, contentType?, preferredRetailers? }` | handler checks `getUser(req)` | `supabase/functions/find-product-listing/index.ts` |
| `moderation` | `ImageUploadService.uploadItemImage` (`ImageUploadService.ts:74`) | `{ imageBase64, contentType: 'image/jpeg', source, purpose }` (`source` = the screen's route name; `purpose` = `item_photo` or `list_cover`), returns `{ url }`; 403 `not_allowed` for an under-13 account whose flag is off | `verify_jwt = false` in `config.toml`, but the handler calls `getUser(req)` and returns 401 itself | `supabase/functions/moderation/index.ts` |
| `profile-photo` | `ImageUploadService.uploadProfilePhoto` / `removeProfilePhoto` | `{ imageBase64, contentType: 'image/jpeg', source }` returns `{ url }`; `{ remove: true }` returns `{ url: null }`; refuses setting a photo with 403 `not_allowed` for accounts of children under 13 (`is_minor`) unless the PostHog flag `under-13-profile-photos` is on for them | as `moderation` | `supabase/functions/profile-photo/index.ts` |
| `sync-feedback-to-sheets` | not called by the client | — | — | `supabase/functions/sync-feedback-to-sheets/index.ts` |

The secrets these functions use are `GEMINI_API_KEY` and `GROQ_API_KEY` (Gemini first, Groq as fallback; optional `GEMINI_MODEL` / `GROQ_TEXT_MODEL` / `GROQ_VISION_MODEL`; see `supabase/functions/_shared/llm.ts`), `TAVILY_API_KEY`, `SIGHTENGINE_API_USER` and
`SIGHTENGINE_API_SECRET`. They are set as Supabase secrets, not client env vars (see `.env.example`).

## RPCs (`supabase.rpc`)

| RPC | Service method | File:line |
|---|---|---|
| `join_list_by_code` | `ListService.joinListByCode` | `ListService.ts:447` |
| `create_conversation` | `MessageService.getOrCreateConversation` | `MessageService.ts:76` |
| `get_conversation_other_participants` | `MessageService.listenToConversations` | `MessageService.ts:166` |
| `get_public_profiles` | `UserService.getUserProfiles`, `FriendService.listenToFriends` | `UserService.ts:243`, `FriendService.ts:171` |
| `find_profile` | `UserService.searchUsers` (exact match) | `UserService.ts:203` |
| `is_username_available` | `UserService.isUsernameAvailable` | `UserService.ts:211` |
| `register_push_token` | `PushNotificationService.register` | `PushNotificationService.ts:56` |
| `unregister_push_token` | `PushNotificationService.unregister` | `PushNotificationService.ts:102` |

## Tables (`supabase.from`)

| Table | Read | Write | Realtime | Service |
|---|---|---|---|---|
| `lists` | getList, listenToOwnedLists, listenToArchivedLists, `useLists.fetchLists` | createList, updateList, archive/unarchive, deleteList | yes | ListService, useLists |
| `list_members` | listenToSharedLists, ListEditScreen participants | createList (owner row) | yes | ListService, `ListEditScreen.tsx:119` |
| `items` | getItems, listenToItems | addItem, updateItem, deleteItem | yes | ListService, ClaimService |
| `claims` | listenToClaimsForList | claimItem, unclaimItem | yes | ClaimService |
| `friends` | listenToFriends | sendRequest, accept, decline, remove | yes | FriendService |
| `conversations`, `conversation_participants` | listenToConversations | via RPC | yes | MessageService |
| `messages` | listenToMessages | sendMessage | yes | MessageService |
| `profiles` | getUserProfile | createUserProfile, updateUsername, updatePreferredRetailers, updateNotificationPreferences | — | UserService |
| `feedback` | — | submitFeedback | — | FeedbackService |
| `app_config` | checkForUpdates | — | — | UpdateService |
| `error_logs` | — | CrashLogger | — | LoggingService |

`notificationListener.ts` also reads `lists`, `list_members`, `conversation_participants` and `items` to enrich
incoming realtime events into notifications.

## Server-sent push

`supabase/migrations/011_push_notifications.sql` adds the `push_tokens` and `push_sends`
tables, the register/unregister RPCs, and 5 triggers. The triggers call `net.http_post` to `https://exp.host/--/api/v2/push/send`. The client only
registers its token. Rollback: `supabase/rollbacks/011_rollback.sql`. SQL tests:
`supabase/tests/push_notifications/`.

## Storage

Items hold up to 6 photos in `items.image_urls` (the first, the cover, is copied to `image_uri` for older app
versions). The app may only put photos stored in `item-images` there; photos from a store's page are downloaded
by the app and uploaded through `moderation` on save (`supabase/migrations/017_item_photo_carousel.sql`).

A list's cover photo is `lists.cover_photo_url`, shown on the dashboard. It's uploaded through `moderation`
(logged with source `ListEdit`) and, like item photos, must be a file in `item-images`
(`supabase/migrations/018_list_cover_photos.sql`).

Under-13 accounts (`profiles.is_minor`) may upload each kind of photo only while its PostHog flag is on for
them: `under-13-profile-photos`, `under-13-item-photos` (item photos, including ones from a link) and
`under-13-list-covers`. Both the app (`usePhotoUploads`) and the Edge Functions (`_shared/minorPhotoAccess.ts`,
which asks PostHog's `/flags` API with `POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST`) check them. A flag that is
missing, off, or can't be read counts as off. Other accounts never check them.

Bucket `profile-photos` (public read): written only by the `profile-photo` Edge Function, which also sets
`profiles.photo_url`; the app can't change that column itself (`supabase/migrations/016_profile_photos.sql`).

Bucket `item-images`. Clients upload only through the `moderation` Edge Function, which writes with the admin
client after the image passes moderation (`supabase/migrations/003_item_images_storage.sql`).

Every upload attempt goes through `moderateImage` in `supabase/functions/_shared/imageModeration.ts` first
(rules in `_shared/moderationRules.ts`). It logs the attempt in `image_uploads` (user, SHA-256, size, source
page, Sightengine's full answer, a plain summary, `passed_moderation`, `upload_succeeded`;
`supabase/migrations/015_image_upload_moderation_log.sql`). Clients can't read it; review it in the Supabase
dashboard. Flagged images are never kept: judge a rejection from Sightengine's per-category scores.

## Auth patterns

**Email/password.** `AuthService` (`src/services/AuthService.ts`):
- `login` (`:22`), `register` (`:40`), `logout` (`:60`)
- Emails are trimmed and lowercased before every call.

**Password reset.** These methods back the flow:
- `sendPasswordReset(email)` (`:76`) calls `resetPasswordForEmail` with `redirectTo: giftlistapp://reset-password`
  (`:79`).
- `startRecoveryFromLink(access, refresh)` (`:88`) calls `supabase.auth.setSession` with the tokens from the link
  (`:89`).
- `updatePassword(password)` (`:100`) calls `supabase.auth.updateUser({ password })` (`:101`).

The flow, end to end:
1. `ResetPasswordScreen` requests the email.
2. The user taps the link on the phone, and Supabase redirects to the app scheme.
3. `useAuth` parses the URL and starts recovery.
4. `RecoveryNavigator` shows `SetNewPasswordScreen`.
5. Saving calls `updatePassword`, then the user is signed in.
6. Cancelling unregisters the push token and signs out the recovery session locally.

The email template lives at `supabase/templates/recovery.html`.

**Session.** Stored in AsyncStorage and auto-refreshed. `useAuth` only reloads the profile when the session's
user id changes, so a token refresh no longer swaps the app for a spinner (`useAuth.ts:189`, commit `812114c`).

**Routing guard.** `RootNavigator` picks recovery, app or auth navigator from `useAuth()`. See
[navigation.md](navigation.md).

**Authorization.** Postgres RLS on every table. Screens re-check ownership only for UX (ListEdit, ListDetail).
- `008_lock_down_access_rules.sql` and `010_protect_profile_flags_and_feedback.sql` tighten RLS.
- `009` is parked in `supabase/later/`.

**Edge Functions.** The bearer token is resolved with `_shared/supabase.ts:getUser`.

## Error handling

- **Services and hooks:** services throw. Hooks catch, set `error` and call `CrashLogger.error(err, 'Context.name')`.
  That logs to Sentry and the `error_logs` table.
- **Auth errors:** `mapAuthError` (`AuthService.ts:123`) maps Supabase Auth errors to friendly copy. That includes
  server-side failures and the built-in email sender refusing an address.
- **Scraping:** `RetailerService.fetchItemMetadata` swallows errors and resolves to `{}`, so scraping failures
  never block the form.
- **Image upload:** `ImageUploadService` throws a typed `ImageUploadError` (`ImageUploadService.ts:35`). It
  separates rejected images from the moderation service being unavailable, and fails closed.
- **Timeouts:** **no request timeouts** are set on any Supabase call. The project rule asks for 15 s by default
  (`.claude/rules/common/security.md`).
