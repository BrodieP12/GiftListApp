# Push notifications

Push notifications reach a phone while GiftList is in the background or
closed. Before this, notifications only came from the app's realtime listener,
which stops working soon after the app leaves the screen.

## How it works

```mermaid
graph LR
    A[User does something<br/>sends a message, adds a gift…] --> DB[(Supabase)]
    DB -->|trigger works out who to tell<br/>and checks their preferences| E[Expo push service]
    E -->|Firebase Cloud Messaging| P[Recipient's phone]
```

- **App** (`src/services/PushNotificationService.ts`): after the user allows
  notifications, the app gets the phone's Expo push token and saves it with
  the `register_push_token` database function. Logging out removes it.
- **Database** (`supabase/migrations/011_push_notifications.sql`): triggers
  on `friends`, `messages`, `items`, `list_members` and `claims` follow the
  same rules as the realtime listener (`src/services/notificationListener.ts`):
  - who hears about what (for example, claims are never shown to the list owner)
  - the same wording
  - each person's on/off switches in Notification Preferences

  They send through Expo's push service with `pg_net`. There's no Edge
  Function or secret to manage.
- **No doubles:** while the app is open, the realtime listener shows alerts
  and incoming pushes are hidden. In the background, pushes take over and the
  listener stays quiet.
- **Housekeeping:** Expo reports phones that uninstalled the app
  (`DeviceNotRegistered`); those tokens are deleted the next time a push is
  sent.
- **Mutes** (migration 012): people can mute one chat (chats are 1:1, so
  that's one person's messages) or one list, from the bell in its header or
  under People and Lists in Settings → Notifications. Mutes are saved in
  `profiles.notification_preferences` (`mutedConversationIds`,
  `mutedListIds`); the app checks them for in-app alerts and `send_push`
  checks them (`push_muted`) before sending. A mute covers messages, new
  items, members joining and claims; friend requests aren't tied to a chat or
  list, so they only follow the Friend Requests switch.
- **Rollout:** push is behind the same PostHog `notifications` feature flag
  as the rest of notifications. Only people with the flag on are asked for
  permission, so only they register for push. If the flag is later turned off for
  someone, the app removes all their devices on next launch
  (`unregister_my_push_tokens`, migration 012).

Pushes never include an email address, because they can appear on a locked
screen. Without a username or full name, the person shows as "Someone".

## Update notifications

Migration 021 adds pushes for when a new version of GiftList is ready. They
follow the **App Updates** switch in Notification Preferences (on by
default) and the all-notifications switch, and only go to Android phones.

- **Each phone's version.** The app registers for push on every launch and
  now sends its version (`push_tokens.app_version`). Builds from before this
  change don't send it, so those phones get no update pushes until they run
  a build or OTA update that does.
- **Play release** ("GiftList 1.1.0 is out"). Sent when `latest_version` in
  `app_config` goes up, to phones on an older version. That's the step that
  says the release is live, so nobody hears about it before they can
  install it. Tapping opens GiftList's Play listing. Lowering the version or
  editing anything else in the row sends nothing.
- **Over-the-air update** ("GiftList update ready"). Sent by the *Publish OTA
  update* workflow when *Notify users* is ticked, to phones on the same app
  version (the only ones the update reaches), after the update is live.
  Tapping downloads it and restarts into it straight away instead of
  waiting for the next cold start.
- While the app is open the push is hidden like every other push; the app
  checks for updates on its own then.

The database function behind both is `send_app_update_push(kind, version,
title, body)`. To send one by hand from the SQL editor, e.g. after a Play
release without changing `app_config`:

```sql
select public.send_app_update_push('store', '1.1.0', 'GiftList 1.1.0 is out', 'Tap to update and see what''s new.');
```

It returns how many phones it sent to.

## One-time setup

Android pushes are delivered by Firebase Cloud Messaging (FCM). This uses
Firebase only for delivery, not as a backend or SDK in the app. The project
already has a Firebase project, `giftlistapp-557ce`, which can be reused.

1. **Register the Android app in Firebase.** In the Firebase console, open the
   project → *Project settings* → *Your apps* → *Add app* → Android. Use
   package name `com.brodiepasker.giftlistapp`, then download
   `google-services.json`.
2. **Give the file to EAS builds.** Don't commit it (it's gitignored). On
   expo.dev → project → *Environment variables*, add a **File** variable
   named `GOOGLE_SERVICES_JSON` for the **production** environment (and
   preview/development if you build those) and upload the file.
   `app.config.js` picks it up. For a local build, put the file in the
   project root instead.
3. **Let Expo send through FCM.** In the Firebase console → *Project
   settings* → *Service accounts* → *Generate new private key*. Then on
   expo.dev → project → *Credentials* → Android →
   `com.brodiepasker.giftlistapp` → *FCM V1 service account key*, upload that
   JSON. Keep the key file private; don't commit it.
4. **Apply the database change.** Merging to `main` runs `supabase-deploy.yml`,
   which applies migration 011 (it also turns on the `pg_net` extension).
5. **Ship a new Play build.** Adding Firebase is native config, so an
   over-the-air update isn't enough. Release as usual (see `CI_CD.md`).
6. **Turn on the PostHog `notifications` flag** for the people who should
   get notifications.

## Checking it works

1. On two phones with the new build, sign in as two accounts with the flag on.
   Allow notifications when asked.
2. In Supabase → SQL editor: `select user_id, platform, updated_at from push_tokens;`
   should show a row per phone.
3. Close the app on phone B (swipe it away), then send B a message from phone
   A. B should get "Message from …" within a few seconds. In a group chat the
   title is the group's name and the text starts "Name: …"; in a list's givers'
   chat the title is "<list> · givers", and the list's owner never gets it.
4. If nothing arrives:
   - No `push_tokens` row: the app couldn't get a token. Check Sentry/PostHog
     logs for `PushNotificationService.register`. "Default FirebaseApp is not
     initialized" means step 2 was missed or the build predates it.
   - A row exists: in the SQL editor, run
     `select status_code, content from net._http_response order by created desc limit 5;`
     to see Expo's answer. An FCM credentials error means step 3 was missed.

## Tests

- App: `PushNotificationService.test.ts` and the push cases in
  `NotificationService.test.ts` (run with `npm test`).
- Database: `supabase/tests/push_notifications/run.sh` applies 011 and 012 and runs the checks of the
  triggers against a local Postgres 16+. They cover who gets each alert, the
  wording, preferences, mutes, permissions, dead tokens and batching. CI doesn't run
  them; run them after changing the migration.
  `supabase/tests/update_push/run.sh` does the same for update pushes (021):
  versions, who gets each kind, the `app_config` trigger and the switch.
  `supabase/tests/claim_stages/run.sh` covers claim stages (024): the
  owner's "A gift for you has arrived" push (once, and never what or from
  whom), the 10-day reservation reminder and the release 4 days after it.
  `supabase/tests/occasions/run.sh` covers occasion reminders (026): two
  weeks and three days before, only to people who haven't claimed anything,
  never the owner, once each, and again next year for yearly occasions.
  `supabase/tests/thank_yous/run.sh` covers thank-yous (027): a friend's
  goes into your chat, anyone else's is a "thank_you" push titled
  "Sam says thank you" with the message as its text.
  `supabase/tests/group_gifts/run.sh` covers group gifts (028): the other
  givers (never the owner) are told when one starts, people who chipped in
  when it's bought (with what they owe) or called off, and its chat's
  pushes are titled "<item> · group gift".
  `supabase/tests/gift_exchanges/run.sh` covers gift exchanges (029):
  everyone in an exchange gets "Names drawn for <name>" when the
  organiser draws.
  `supabase/tests/order_tracking/run.sh` covers order tracking (030): at
  most one "order_tracking" push per forwarded email ("Red road bike marked
  bought" or "Is this order a gift?"), only to the person who forwarded it;
  a delivered order gives the list owner the usual "A gift for you has
  arrived", once per gift and never saying what, where from or who from.

## Undo

`supabase/rollbacks/021_rollback.sql` stops update pushes and forgets
phones' versions. Roll the app back first: builds that send their version
can't register for push without 021 (their other notifications keep working).

`supabase/rollbacks/012_rollback.sql` makes pushes ignore mutes again (run it
first if undoing both). `supabase/rollbacks/011_rollback.sql` stops all pushes
and deletes saved tokens. The app keeps working and its in-app notifications are unaffected.
