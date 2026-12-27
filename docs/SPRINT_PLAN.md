# Sprint Plan

Built from `docs/AuditReport.md`, the migration notes, and the 300-item table in `docs/PLANNED_FEATURES.md`. Every audit finding was re-checked against the code on 2026-09-23. The audit predates the Supabase migration, so several findings are stale.

**Sizing:** each sprint is ~1 week for one developer. Feature numbers (`#N`) are the row numbers in the Priority Overview table in `PLANNED_FEATURES.md`.

> **Numbering warning:** the detail sections in `PLANNED_FEATURES.md` reuse numbers that do not match the table (for example, the detail section "19. Surprise Me" is table row #97, and "39. Audience-Specific Visibility" is table row #100). This plan always uses **table** numbers and names the feature.

---

## Part 1: Bug sprints

### Audit findings that no longer apply
| Audit item | Status |
|---|---|
| Insecure `http://ip-api.com` fallback in CreateProfile | Gone (no match in `src/`) |
| Client-side role assignment in `createList` | Mostly handled: a DB trigger adds the owner. The explicit upsert at `ListService.ts:114` is now only a defensive duplicate |
| `ErrorBoundary` missing | Exists and is wired in `App.tsx` |
| Firebase Cloud Functions are dead code | Still present in `functions/`, but nothing in `src/` calls them |

### Still-open findings, plus new ones found while verifying
| ID | Severity | Finding | Where |
|---|---|---|---|
| B1 | **High** | **Claim privacy relies on a client-supplied `list_owner_id`.** The INSERT policy only checks `auth.uid() != list_owner_id` and never checks that the claimer is a list member. A modified client can claim items on lists it cannot see, or set a fake `list_owner_id`. The "owner can't see who claimed" SELECT policy trusts the same column. | `001_initial_schema.sql:186-205`, patched in `002:82-90` |
| B2 | **High** | **Claim race and item locking.** `claims.item_id` is the primary key, so double-claims are blocked by the DB. Confirm the client handles the conflict error gracefully rather than showing a generic failure. | `ClaimService.claimItem` |
| B3 | High | Share codes use `Math.random()` and are checked for collisions only by the unique constraint. Move generation to an RPC using `gen_random_bytes` and retry on collision. | `ListService.ts:44` |
| B4 | High | Test suite is unusable: 17 of 18 suites fail. Causes: (a) a nested duplicate folder `GiftListApp-main/GiftListApp-main/` is picked up by Jest, (b) `functions/` tests need `@google/genai`, (c) `useLists.test.tsx` and `useListDetail.test.tsx` still target the removed Firestore API. | `jest` config, `src/hooks/__tests__/` |
| B5 | Med | `tsc` errors: `FriendsScreen.tsx:106` navigate typing (`MessagesTab` is not in the param list), `useLists.test.tsx` calls a removed method, and `supabase/functions` is compiled by the app's tsconfig (Deno types). | listed |
| B6 | Med | Unfiltered or overly broad realtime subscriptions in Claim, Friend and Message services (over-fetching). Channel names use `Date.now()`, so each mount opens a new channel. Verify that unsubscribe reliably runs on unmount. | `*Service.ts` |
| B7 | Med | Untested flows from the migration notes: list creation and items, claim/unclaim, join by share code, feedback submission. | see Sprint 1 |
| B8 | Med | `DashboardScreen` uses an index-based `keyExtractor` (`ListDetailScreen` already uses `item.id`). `FlatList` is imported from `react-native-gesture-handler` in Dashboard and ListDetail. | `DashboardScreen.tsx:3,169`, `ListDetailScreen.tsx:5` |
| B9 | Med | N+1 queries: `MessageService` fetches the last message per conversation, and `ClaimService` does a redundant items lookup. | services |
| B10 | Low | `searchUsersByEmail` uses `ilike '%q%'` (table scan), and lets users enumerate emails. Prefer exact or prefix match. | `UserService.ts:136` |
| B11 | Low | `createStyles(colors)` is rebuilt on each render. `GiftItemRow` and `GiftListRow` are not memoized. | components |
| B12 | Low | Leftover Firebase: `@react-native-firebase/*` still in `package.json`, orphaned `functions/`, `firebase.json`, `google-services.json`, and `gemini.md` describing the wrong backend. | repo root |
| B13 | Low | `CreateProfile.tsx` is a state-heavy component (`useReducer` or a form library would help). (The `ItemFormScreen` image aspect is already `[1, 1]`, so that audit item is done.) | screens |

### Bug Sprint 1: Make it safe and verifiable
**Goal:** the test suite is green and the core loop (list → item → claim → join) is verified on-device.
- B4: delete or exclude the nested duplicate folder, delete `functions/` (dead), rewrite the two stale hook tests for the Supabase `ListService`, and add `jest.setup.js` with the AsyncStorage mock. Exit criterion: `npx jest --no-watchman` is green and runs in CI.
- B5: fix the `tsc` errors and exclude `supabase/functions` from the app tsconfig.
- B1 and B2: new migration `004_claims_security.sql`. Derive `list_owner_id` from `items → lists` with a trigger (or a `claim_item` RPC that checks membership and rejects owner claims). Add a unit or SQL test for "owner cannot claim own item" and "non-member cannot claim". Handle the duplicate-claim error in the UI.
- B7: manually walk through the four untested flows on the emulator and record results in the memory note. Fix whatever breaks.
- **Done when:** green tests, `tsc` clean, the four flows verified, and claims are server-enforced.

### Bug Sprint 2: Performance, data integrity, and cleanup
**Goal:** remove the known scale problems and the Firebase remnants.
- B3: `create_list` RPC that generates a secure share code with collision retry, in one transaction. Drop the client upsert.
- B6 and B9: tighten realtime filters. Add a `get_conversations_with_last_message` RPC or view. Remove the redundant query in `ClaimService`.
- B8, B10 and B11: FlatList fixes, memoized rows, and a prefix or exact-match email search.
- B12: remove unused Firebase packages (keep Crashlytics or Analytics only if still wanted), and delete `firebase.json`, `google-services.json` and the `functions/` remnants. Update `gemini.md` to say the backend is Supabase.
- B13: refactor `CreateProfile` state only if time remains.
- **Done when:** a Dashboard with about 50 lists and a long conversation list scroll smoothly, and `package.json` matches what the code uses.

---

## Part 2: Foundation sprint (required before most features)

Checking the code showed two gaps that many of the 300 features silently depend on:

1. **No push-notification infrastructure.** There is no `expo-notifications`, no device-token table, and no notification sender. Many planned features (reminders, alerts, delivery pings, waitlist, digest) need this.
2. **No `event_date` or `occasion` on `lists`.** About 8 features depend on it (#13, #16, #18, #20, #34, #35, #53, #99). Table row #19 is the one that introduces it.

### Foundation Sprint (call it F1)
- Add `event_date` and `occasion` to `lists`, plus a date picker in `ListEditScreen` and a countdown chip in `ListDetailScreen`. This is the core of #19 (the reminder Edge Function part of #19 lands in Sprint 5 with #37). Also add an occasion badge (#119).
- Add `push_tokens` and `notifications` tables and an Edge Function `send-push`, using Expo push (simplest with this stack, no Firebase needed). Register tokens on login.
- Add a `pg_cron` skeleton and one example scheduled job, so later features only add SQL.
- Add a notification history screen (#131), mark-all-read (#130) and per-list mute (#137). These reuse the new tables, and they give the push work something visible to verify.
- **Done when:** a test push reaches the emulator or device, the countdown chip shows, and a cron job runs.

---

## Part 3: Feature sprints

Rules used to group features: (1) put dependencies before dependents, (2) group features that touch the same files or tables so migrations and QA happen once, (3) keep each sprint's theme easy to explain, (4) defer the XL and Business tiers.

### Store build 1.1.0: native features and groundwork
Native modules can only reach users through a store build, so this release bundles the planned features that need one, plus the native pieces for features that can then ship over the air. Status as of 2026-12-17:

| Feature | Status | What's left |
|---|---|---|
| #24 "Gift This" Share Sheet | **Done** (Android). Share a link, text or photos to GiftList → pick a list → Add Item opens with the link read and photos in. `expo-share-intent`, `ShareIntentHandler`, `SharedContent`. The plan's `Linking.getInitialURL()` approach can't read Android's shared text, hence the module. | iOS needs the share extension (`disableIOS` is on in app.json) |
| #166 In-App Browser | **Done**, as a Chrome Custom Tab (`expo-web-browser`) rather than the planned WebView | — |
| #113 Haptics on Claim | **Done**, with a Vibration switch in Settings › Appearance (`HapticsService`) | — |
| #17 QR / tappable invite links (also #63, #158) | **Built, behind the `invite-links` flag.** `https://gifttrack.app/list/CODE` is a verified App Link in the build; opening it (or `giftlistapp://list/CODE`) shows the Join modal with the code. With the flag on, share messages lead with the link. The site in `web/` serves `assetlinks.json` and an invite page for people without the app | Deploy `web/` to gifttrack.app with the real signing fingerprints, check verification, then turn on the flag; the QR code UI |
| #178 Social Login (Google) | **Groundwork.** `@react-native-google-signin/google-signin` installed; `GoogleSignInService` (ID token → Supabase); `google-sign-in` PostHog flag | OAuth clients + SHA-1s in Google Cloud, Supabase Google provider, profile completion for new Google users (username, date of birth), the button |
| #34 Calendar Integration | **Groundwork.** `expo-calendar` (plugin, calendar permissions); `CalendarService` (system editor, or direct add with a reminder) | `event_date` on lists (#19), the button |
| #92 Share Card | **Groundwork.** `react-native-view-shot` + `expo-sharing`; `ShareCardService` captures a view at 1080×1920. Drawn on the phone instead of the planned server render | The card design and the button |

### Dead links, price tracking, other shops and list tools
No native code, so none of this needs a store build: the server parts deploy with `supabase/`, and the app parts can ship in any OTA update. Status as of 2026-12-17:

| Feature | Status | What's left |
|---|---|---|
| #142 / #165 Dead-link detection | **Built, behind `dead-link-detection`.** Migration 022 (`item_link_checks`, kept apart from `items`); Edge Function `check-item-links` (only 404/410, a product redirecting home, a "not found" page or a dead domain count; blocks and timeouts never do; broken only after two checks in a row); `LinkHealthService`. App: "Link may not work" in place of the row's link; one owner banner ("2 links may not work", Review shows just those, closing it lasts until another link breaks); a note in the item sheet with "Update link" for the owner | Run `supabase/later/schedule_item_checks.sql` (needs its Vault secrets; done on the live project, and the functions read the secret from Vault since migration 031), watch a few runs, then turn the flag on |
| #67 Price Alert Subscriptions | **Built, behind `price-tracking`.** Migration 022 (`price_alerts`, private to the watcher, 50 active max); Edge Function `check-prices` (structured data and Shopify JSON only, never guesses); `price_drop` push once per new low; "Price Drops" notification switch. App: "Watch price" row and sheet (5/10/15% off or any price; Save / Stop watching) for people buying; a lower tracked price shown with the owner's struck through, on rows and in the sheet | Same schedule step. Shops that block automated requests (Amazon, mostly) give no price |
| #227 Price Trend History | **Built, behind `price-tracking`.** `price_history` (180 days); `latest_item_prices` (migration 023); 30-day chart with low/high and a dashed line at the viewer's alert price (`PriceHistoryCard`), once there are two reads | Same schedule step |
| #74 Retailer Price Comparison | **Built, behind `compare-prices`.** Migration 023 (`item_offers`: results per item for a day, shared by everyone on the list; `offer_lookups`: 20 searches per person per day); Edge Function `item-offers` (Tavily search, then each shop's own page for its title and structured price; matching in `_shared/offers.ts` drops other models, accessories and non-shops). App, all in the item sheet so list rows stay short: "Cheaper at <Shop> · $X" under the price for people buying (tap to open it there), and "See where it's sold", a sheet of every shop (the list's own link first, then others cheapest first, "Save $X", "Check price" when a shop states none); it searches the first time it's opened each day | Create the flag; watch Tavily usage. Only searched when someone taps "Compare prices", so cost follows use |
| Shop icons | **Built, behind `shop-icons`.** Migration 023 (`retailer_icons` + public `retailer-icons` bucket); Edge Function `retailer-icons` (fetched server-side, so shops aren't sent to a favicon service; type read from the file, SVG never kept; kept 30 days, "no icon" retried weekly); `RetailerIconService` batches a screen's requests into one call. App: "Open on Walmart" with its icon in the item sheet and in "See where it's sold". List rows no longer carry the store link (it's in the item sheet), leaving room for priority and tags | Create the flag |
| #108 Item search, sort by price, Unclaimed filter, item count | **Done (no flag).** `utils/itemFilters.ts`; search over name, description, tags and shop; a "Filter" button beside the search opens the sort and show choices (badge counts those in effect); Price sort (tap again to flip; unpriced last); Unclaimed for people buying only; "4 items" / "2 of 4 items" with Clear | Nothing |
| #8 follow-up: reuse your own tags | **Done (no flag).** The item form offers the tags you've used on any of your items (most used first, up to 20) before the presets (`ListService.getMyTags`, `tagChoices`) | Nothing |

**Feature Sprints 1–12 cover the Small and Medium features plus the highest-value Large ones.** The remaining features (mostly XL, L and Business) are grouped into themes at the bottom and should be re-planned after Sprint 12, once real usage data exists. A few features are not yet placed in a sprint or theme (for example #43 Trending Items, #54 Friend Activity Feed, #75 Gift Inspiration, #81 Multi-Occasion Planning, #90 Multi-Language, #94 Public Profile, #64 Compatibility Score, #65 Household Lists, #66 Secret Santa, #69 Bulk Import), so sweep these into Sprint 12 or the later themes when you review.

### Sprint 1: Item essentials (all Small, all `items` table)
One migration, one pass through `ItemFormScreen` and `GiftItemRow`.

> **Status (2026-12-16):** done: #125 char count; #1 Priority, #8 Tags, #121 "Added X ago" and #150 Read more (migration 020). Partly done: #120 (sentence-case keyboard only, by choice), #149 (photos can be removed on the Edit Item screen, not from the item sheet). Not started: #12, #9. **Moved:** #101 Color and #102 Size will be account/profile preferences instead of item fields; do them with the Sprint 6 profile work. #6 Need By, #10 Private Owner Notes and #3 Giver Notes moved to [Nice to have, not needed](#nice-to-have-not-needed).
- #1 Item Priority, #8 Tags, #12 Condition, #101 Color, #102 Size
- #9 "Already Own" flag
- #125 Char count on description, #120 Auto-capitalise names, #121 "Added X days ago", #149 Remove item photo, #150 Expand/collapse descriptions

### Sprint 2: The claim experience
Rebuild claim state so every later claim feature sits on it. Uses the server-enforced claim path from Bug Sprint 1.

> **Status (2026-12-17):** built, behind `claim-stages`: #2 (Reserved, then Bought), #5 (Delivered), #25 (the owner's "A gift for you has arrived" ping, never what or from whom), #99 (one reminder 10 days after reserving) and the basic part of #22 (an unbought reservation is released 4 days after its reminder). Migration 024: `claims.stage` and its times, `set_claim_stage()` (claimer only), `process_claim_reservations()` run hourly by pg_cron; only claims made by an app showing stages (`auto_release`) are ever released, so old claims and older apps are untouched. App: "Reserve" and "I bought it" on rows, a line saying where a claimed gift has got ("Reserved by Jordan · not bought yet", "Bought by Mum", "Delivered"), the "Your gift" stepper in the item sheet with "Release this gift", and "Gift Arrivals" / "Reservation Reminders" notification settings. Tests: `supabase/tests/claim_stages/run.sh`, `ClaimStages.test.tsx`. **To turn on:** merge (the migration schedules the job), then turn the flag on. Not started: #26, #98, #140.
- #2 Soft vs Hard Claim, #5 "In My Cart" Delivery Stage, #26 Pre-Claim Confirmation (basic version: item details and a note, and Gift DNA slots added in Sprint 6)
- #22 Timed Reservations, #98 Item Waitlist, #140 "Claim on Behalf of", #113 Haptics on claim
- #25 Delivery Confirmation Ping, #99 Claim Purchase Reminder (both need F1 push)

### Messaging: group chats, givers' chats and cards
> **Status (2026-12-17):** built, behind two flags.
> - `group-chats`: named group chats of friends (Messages → group icon), with rename, add friends and leave in Chat Details; and each shared list's **givers' chat**, opened from the list's header (comments icon) or offered right after joining a list. The list's owner can never be in or read it: the database refuses them (`guard_list_chat_participant`, `can_message`), leaving a list leaves its chat, and the chat opens with "Sam can't see this chat. It's only for the people giving."
> - `chat-cards`: "Send in a chat" for an item (item sheet) or a list (paper-plane in the list header), and the + in any chat. The database fills the card in from the real item or list, only if the sender can see it, and never with claims. Older app versions see a plain line such as "Shared an item: Bike".
> - Migration 025; tests `supabase/tests/group_chats/run.sh`, `MessageService.test.ts`, `ConversationScreen.test.tsx`, `SendToChatSheet.test.tsx`.
> - Group gifts have their own chat kind, `gift` (migration 028): the organiser and everyone who chips in, and nobody can add anyone else. Gift exchanges have one too, `exchange` (migration 029), with everyone in the exchange.

### Sprint 3: List management and Dashboard polish
All Small, mostly `DashboardScreen`, `ListDetailScreen`, and `GiftListRow`.
- #106 Pin list, #107 Dashboard sort, #111 Unclaimed count badge, #152 Member count, #153 Lock icon, #147 Card/Row toggle, #133 Density
- #108 Item search within list, #122 Newest-first, #110 Total list value, #109 Price display toggle for owners
- #13 Smart Archive, #129 Mark list fulfilled, #123 Swipe to archive, #124 Swipe to delete item, #105 Bulk delete, #104 Drag to rank
- #115 Recently viewed, #154 Quick-toggle privacy, #136 List description/tagline, #135 Custom emoji

### Sprint 4: Fast item entry and sharing
Reducing the effort of adding items and getting people onto a list.
- #103 One-tap add from clipboard URL (`expo-clipboard` is already installed), #11 Duplicate detection, #114 Auto-save draft, #24 "Gift This" Share Sheet, #116 Copy item URL
- #17 QR Code Sharing, #143 Quick-share code, #151 Copy share code, #117 Leave a shared list, #118 Decline invitation
- #4 Surprise Mode toggle, #7 List Visibility Windows, #97 "Surprise Me" random pick

### Sprint 5: Occasions and reminders (builds on F1)
> **Status (2026-12-17):** the core is built, behind `occasions`: #19 (an occasion on a list: Birthday, Christmas, Wedding, Baby, Anniversary or Other date, optionally every year), #20 (people a list is shared with who haven't claimed anything get "Sam's birthday is in 2 weeks" and a 3-day reminder, every year for yearly ones; the owner never learns who) and #34 ("Add to calendar" on the list and in list settings). Countdowns show on My Lists and at the top of a list; owners of a list with no date see a closable "When's the day?" card. Migration 026: `lists.occasion_*`, `next_occasion_date()`, `process_occasion_reminders()` run daily by pg_cron. Tests: `supabase/tests/occasions/run.sh`, `occasions.test.ts`, `OccasionHeader.test.tsx`. Not started: #160, #21, #16, #172, and a date when creating a list.
- #20 Birthday and Occasion Reminders, #160 Monthly Occasion Calendar View, #34 Calendar integration, #21 Occasion Templates
- #37 Read Receipts (needed by reminders and by #38), #32 New Item Alert, #31 Announcement Posts
- #16 Annual List Cloning, #172 Occasion-specific onboarding prompts

### Sprint 6: Profile and Gift DNA
- #23 Gift DNA Profile, #163 Profile Photo Upload, #144 Profile completion prompt, #132 First-name-only, #134 Default privacy memory, #141 Last-active status
- Wire Gift DNA into the claim-confirmation screen from Sprint 2 (finishes #26)
- #15 Currency auto-detection, #145 App version and changelog, #146 Scheduled night mode, #30 Accessibility Mode (do it after the Bug Sprint 2 style and memoization cleanup, since it touches every hard-coded font size)

### Sprint 7: After the occasion
> **Status (2026-12-17):** #18 is built, behind `thank-yous`. Once a list's occasion has come, its owner gets "See who gave what" at the top of the list (for a yearly occasion, for 60 days after each time). It shows each gift and who gave it, `n of m thanked`, Thank (quick phrases and a message; friends get it in their chat, anyone else as a "thank_you" notification) or "Just mark as thanked", and gifts that weren't on the list can be added. Before the day the server refuses, and gifts claimed after the day stay hidden for next time. Migration 027: `gift_thanks`, `last_occasion_date()`, `get_gift_givers()`, `set_gift_thanked()`, `send_thank_you()`. Tests: `supabase/tests/thank_yous/run.sh`, `ThankYouService.test.ts`, `WhoGaveWhatScreen.test.tsx`. Not started: #148, #44, #55.
> **Update (2026-12-25):** different days with different people. In list settings the owner can give anyone the list is shared with their own day (Christmas with Jo on Jan 10); that person's countdown and reminders follow it, and their gifts stay hidden from the owner until the day after it. "Who gave what" now opens the day after the occasion rather than on it. For a yearly occasion a person's day applies once. Migration 035: `list_members.celebrate_on`, `set_member_date()`. Tests: `supabase/tests/member_dates/run.sh`, `occasions.test.ts`, `ListEditScreen.test.tsx`, `WhoGaveWhatScreen.test.tsx`.
> **Update (2026-12-27):** givers decide. A gift stays secret from the list's owner unless its giver says otherwise: the day after, givers get a push ("Tell Sam what you gave?") and a card on the list with "Tell Sam" or "Keep secret" for each gift. "Always tell people what I gave" in Settings › Privacy answers for them (off by default). "Who gave what" shows only shared gifts and no longer counts the ones not given, which would hint at secrets. A date only counts if it was set before the day, so moving a list's date or one person's day no longer opens gifts early, and people on the list are told when a date changes. Migration 036: `claims.shared_with_owner`, `profiles.share_gifts_given`, `lists.occasion_set_at`, `list_members.celebrate_set_at`, `past_gifts()`, `get_my_past_gifts()`, `set_gift_shared()`, `process_share_asks()`. Tests: `supabase/tests/giver_reveals/run.sh`, `ShareGiftsCard.test.tsx`, `WhoGaveWhatScreen.test.tsx`, `PrivacySettingsScreen.test.tsx`.
- #18 Thank You Tracker, #148 Batch Thank-You, #44 Gift Unwrapping Feed, #55 Thank-you photo or video
- #35 Post-Occasion Recap, #53 Resale Suggestions, #14 "Charity Instead"
- #156 Emoji reactions, #157 Wish counter, #155 Mark all claims as seen

### Sprint 8: Trust, safety and social graph
- #127 Block User, #128 Report Item, #47 Dispute Resolution, #49 Giver Anonymous Check-In, #41 Anonymous Gifting
- #28 Friend Groups, #100 Audience-specific visibility (needs #28 and #8), #161 Friend recommendations
- #29 Kids' List Management

### Sprint 9: Giver tools
- #42 Backchannel Giver Chat, #167 List Comment Thread, #38 "Almost Claimed" Nudge, #57 Hot Item indicator
- #27 "Gifted Before" Warning (needs #5 and #26), #56 Gift Exchange History, #58 Gift Value Tracking
- #36 Return Policy, #166 In-App Browser, #175 Side-by-side comparison, #142 Item URL Health Check, #165 Dead-link detection

### Sprint 10: Item depth
- #39 Quantity Tracking, #40 Multiple Images, #45 Savings Progress, #46 Verified Purchase Badge, #68 Item Versions / Alternatives, #159 List Cover Image
- #51 Address Book for Givers, #52 Shared "Do Not Buy" List

### Sprint 11: Notifications and account hygiene (completes F1)
- #162 Notification Preference Centre, #33 Smart Notification Batching, #179 Email Digest, #216 Smart Reminder Escalation
- #193 GDPR Data Export, #194 Account Deletion with full cleanup, #195 Two-Factor Auth, #196 Login Activity Log (**#193 and #194 are legal requirements for app-store and GDPR compliance; pull them earlier if launching soon**)
- #178 Social Login (Apple and Google)

### Sprint 12: Growth and premium packaging
- #164 and #173 Budget tracking and planner, #61 List Analytics, #62 Export to PDF, #63 Unlisted / One-time links, #158 Guest View Link
- #92 Share Card, #93 Premium List Themes, #202 Referral Programme, #203 Family Plan
- #185 Interactive Onboarding

### Group gifts (#73, without payments)
> **Status (2026-12-17):** built, behind `group-gifts`. In an item's sheet, people giving from the list get "Go in on it together": it reserves the item for the group, opens a group gift chat and tells the list's other givers. The card shows the bar (`$220 of $349 · 2 people · $129 to go`), Chip in / change your share, the chat, and for the organiser I bought it, Change price and Call it off. List rows show "Group gift · $220 of $349" in place of the claim button. Once bought, people who chipped in are told what they owe and the organiser ticks them off as paid. No money moves through the app. The list's owner sees none of it; people who chipped in see who pledged what, other givers only the total. Leaving the list, or releasing the group's reservation, calls off what you organised. Migration 028; tests `supabase/tests/group_gifts/run.sh`, `GroupGiftService.test.ts`, `GroupGift.test.tsx`.

### Secret Santa / gift exchanges (#66)
> **Status (2026-12-17):** built, behind `secret-santa`. With it on, the + on My Lists offers "New gift list", "Start a gift exchange" and "Join with a code"; the join box takes exchange codes as well as list codes (it tries the exchange first). An exchange has a name, an optional budget each and gift day, a 7-character code to invite people, a note each person leaves for whoever draws them, pairs the organiser keeps apart (couples), and its own group chat. The organiser draws names once there are 3 or more; the server draws, so nobody (the organiser included) can see who anyone else got, and everyone gets a "Names drawn" push. Then each person taps to reveal who they're getting for, with that person's note. Nobody can join or leave after the draw. Exchanges show at the top of My Lists until a week after their day. Migration 029; tests `supabase/tests/gift_exchanges/run.sh`, `ExchangeService.test.ts`, `ExchangeScreen.test.tsx`. Not done: invite links for exchanges (the gifttrack.app link only opens lists; an exchange link would need a new path in the store build's link settings).

### Order tracking from email (#204, #221, #46)
> **Status (2026-12-17):** built, behind `email-tracking`. Settings › Deliveries sets up a private forwarding address, `orders-<12 characters>@gifttrack.app`, with Gmail filter steps (Gmail's forwarding confirmation code shows up in the app). Each forwarded email goes from Cloudflare Email Routing to the `workers/inbound-email` Worker, then to the `inbound-email` Edge Function, which reads the order (schema.org data in the email, else Gemini), keeps only the order details and discards the email. Items that clearly match a gift the person reserved mark it Bought, then Delivered with the owner's usual "a gift has arrived" push; unsure ones wait in Deliveries ("Is this order a gift?"), and any item can be linked by hand. Deliveries lists gifts on the way (arrival date, steps, carrier link) and delivered; the item sheet's "Your gift" card shows "Purchase verified" and the order. Only the person's own claims are ever touched and the list owner sees none of it. Not for under-13 accounts. Turning it off deletes the address and every order; orders are deleted 120 days after their last update. Migration 030; tests `supabase/tests/order_tracking/run.sh`, `orderEmail.test.ts`, `OrderTrackingService.test.ts`, `DeliveriesScreen.test.tsx`, `OrderEmailScreen.test.tsx`. Email Routing and the Worker are set up on gifttrack.app (see `workers/inbound-email/README.md`); the Edge Function goes live when the branch merges. Not done: live carrier tracking between emails (would need a paid service such as AfterShip), and connecting Gmail or Outlook directly.

### Online search allowance
> **Status (2026-12-18):** built, on for everyone (no flag). Every paid web search (Tavily) counts against one daily allowance per account: "Find Online & Auto-Fill", "See where it's sold" and the search fallback when adding from a link that blocks us. The size is `app_config` `search_limits` `{"per_day": 20}`, changeable in SQL without a deploy. Over the limit, Find Online explains and the person types the details; adding from a link still fills what it can from the page and AI, just without the search. The app shows what's left on List Preferences ("Online Searches"), under the Find Online button and in "See where it's sold" ("18 of 20 online searches left today", or when more arrive). Resets at midnight UTC. Migration 032; tests `supabase/tests/item_checks/run.sh` (tests_032.sql), `SearchAllowanceService.test.ts`, `WhereToBuy.test.tsx`, `RetailerService.test.ts`.

### AI backup provider (Groq)
> **Status (2026-12-18):** built. Every Gemini call (add from link, Find Online's photo step, Refine, reading order emails) goes through `supabase/functions/_shared/llm.ts`: Gemini first, and Groq when Gemini fails, is rate limited, times out or gives an unusable answer. The Groq model is the best one Groq currently offers from the lists in `_shared/llmFormat.ts` (GROQ_MODEL / GROQ_VISION_MODEL pin one); photo questions are skipped on Groq if it offers no vision model. PostHog AI observability records which provider answered; order emails are never sent to PostHog. Needs a Groq key: the `GROQ_API_KEY` Edge Function secret, or `groq_api_key` in Supabase Vault (migration 033). Without one, Gemini simply has no backup. Tests `llmFormat.test.ts`, `supabase/tests/cron_secret/run.sh` (033).

### Encrypted chat messages
> **Status (2026-12-27):** built in two steps. Migration 037 adds the key (Vault secret `messages_key`, made inside the database) and `read_messages()`, which the app now reads chats through; nothing is encrypted yet. `supabase/later/encrypt_messages.sql` then encrypts old and new messages (AES-256, pgcrypto), once phones have the app update: older versions show "Update GiftList to read this message." It protects a leaked backup or copy of the database. It doesn't stop anyone who can run SQL on the live project, developer included, and push previews still pass through Expo and the phone's push service as readable text. Item and list cards, chat names and who is in a chat aren't encrypted. **Deleting `messages_key` loses every encrypted message**; moving to a new Supabase project with pg_dump needs the old project's Vault root key too. Tests `supabase/tests/message_encryption/run.sh`, `MessageService.test.ts`, `notificationListener.test.ts`.

### Web search backups
> **Status (2026-12-18):** built. Every web search (add from link's fallback, Find Online, See where it's sold) goes through `supabase/functions/_shared/webSearch.ts`, which tries Linkup, Exa, Tavily, Bright Data, Serper, SerpApi, ScraperAPI, then Jina, moving on when a service fails, times out or finds nothing. Only services with a key are tried: in Supabase Vault as `linkup_api_key`, `exa_api_key`, `tavily_api_key`, `brightdata_api_key` (plus `brightdata_serp_zone`, the name of a SERP API zone, default `serp_api1`), `serper_api_key`, `serpapi_api_key`, `scraperapi_api_key`, `jina_api_key`, or the same names in upper case as Edge Function secrets (migration 033). A service that answers 401/402/403/429 (out of credit, key refused, rate limited) is skipped for an hour. With no keys at all, Tavily's keyless mode is used, as before. One tap still counts once against the person's daily allowance however many services are tried. Request and answer formats come from each service's own client library; tests `searchFormat.test.ts`. Brave is left out because its free credit needs a card. Key names and setup: `docs/API_KEYS.md`.

### Best Buy Products API
> **Status (2026-12-18):** built, used when `bestbuy_api_key` is in Vault. See where it's sold asks Best Buy's API alongside the web search, so Best Buy shows with its exact current price; price tracking reads Best Buy links' prices from the API (Best Buy blocks page reads); and adding an item from a Best Buy link fills in its name, price, photo and description from the API. Format from Best Buy's own client library (npm `bestbuy`); tests `bestBuyFormat.test.ts`.

### Later themes (re-plan after Sprint 12; not scheduled)
| Theme | Features | Why deferred |
|---|---|---|
| Retailer integrations | #74, #181–184, #186, #198, #199, #215, #227, #67, #70, #177 | Depend on partner APIs and scraping legality |
| Group gifting and payments | #83, #88, #276, #265, #295 (#73 without payments is built, below) | Payments, compliance and Stripe review |
| AI features | #78–79, #82, #197, #208, #212, #237–241, #296, #300 | Need a cost and privacy decision first |
| Big platform bets | #230 web app, #231 iPad, #232–233 wearables, #234–236 voice, #87 and #260 offline | Each is its own project |
| Marketplace, business and enterprise | #242–258, #262, #273–274, #292 | Different product and audience |
| Games and gamification | #72, #191, #210, #217, #220, #266 | Low value, revisit last |

### Nice to have, not needed
Taken out of the sprints because they aren't needed. They stay written up in `PLANNED_FEATURES.md`, and no other planned feature depends on them, so any of them can come back into a sprint later without changes elsewhere.

| Feature | Was in | Parked |
|---|---|---|
| #6 Expiring Items (Need By Date) | Sprint 1 | 2026-12-16 |
| #10 Private Owner Notes | Sprint 1 | 2026-12-16 |
| #3 Giver Notes on Items | Sprint 1 | 2026-12-16 |

---

## Suggested order
`Bug 1 → Bug 2 → F1 → Sprints 1–4 (core polish) → Sprint 5 (occasions) → 6 → 7 → 8–12`

Sprints 1–4 need no new infrastructure and deliver the most visible value per day, which makes them a good way to start after F1.

## Open questions for you
1. Do you want to launch before Sprint 12? If so, move #193/#194 (GDPR and account deletion) and #178 (social login) forward.
2. Free vs Premium: which of the Premium-tagged features should ship free at launch to build the audience?
3. Push provider: this plan assumes Expo push (no Firebase). Say if you would rather keep Firebase Cloud Messaging.
