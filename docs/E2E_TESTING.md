# Automated UI testing (Maestro + monkey)

Two kinds of automated testing drive the real app on an Android emulator or
phone, on top of the unit tests (`npm test`):

| | What it does | Finds |
|---|---|---|
| **Maestro** (`.maestro/`) | Taps through scripted journeys covering the whole app (table below). Takes a screenshot at each step. | Broken features, and (looking through the screenshots) layout bugs |
| **Monkey** (`scripts/e2e/monkey.sh`) | Thousands of random taps, swipes and key presses, in rounds, signing in again before each. | Crashes and freezes nobody thought to test for |

## What the flows cover

| Flow | Accounts | What it does |
|---|---|---|
| `signed-out` | none | Login (and a wrong password), reset password, sign up screens |
| `sign-in` | A | Signs in from a fresh install |
| `lists-and-items` | A | New list; add items (price, priority, tag, description, substitutions); search; filter panel; sort; tag filter; open, edit and delete items; rename the list; archive it and restore it from Settings |
| `item-photos` | A | Add two photos through the phone's picker and crop screen, make one the cover, remove one |
| `profile` | A | New username, What's new |
| `tabs-and-settings` | A | Every tab and Settings page: stores (clear, all, recommended, custom store), light/dark/system mode, seasonal themes, animations, vibration, notifications, deliveries, privacy, archived lists, account (never deletes it) |
| `sharing-and-giving` | A + B | A shares a list; B joins with the code, reserves an item and marks it bought and delivered, starts and calls off a group gift, posts in the givers' chat; A sets the list's day to today and opens Who gave what |
| `friends-and-messages` | A + B | Friend request and accept; messages both ways; a list sent into a chat; a group chat (made, renamed, left); unfriend |
| `exchange` | A + B | A starts a gift exchange, edits it, writes a note; B joins with the code, chats, leaves; A deletes it |
| `paid-features` | A | **Off unless asked for** (they cost money each time): fill in from a store link, Refine, Find Online, compare prices |
| `cleanup` | A | Deletes every list and exchange the flows made |

Features behind a PostHog flag (claim stages, group gifts, group chats,
chat cards, occasions, exchanges, notifications, compare prices) are only
tested when the flag is on for the test accounts; otherwise those steps are
skipped. Not covered: drawing names in an exchange (needs a third person),
push notifications arriving, adding to the phone's calendar, sharing into
the app from another app, and order emails (only the screens are opened).

## You need test accounts

Make two separate accounts in the app (email and password, not Google), for
example `yourname+e2e@gmail.com` and `yourname+e2e2@gmail.com`. **Never use
your real account**: the monkey taps anything, so it can delete or rename
lists, change your username and settings, and log out. It can't delete the
account (that needs DELETE typed in). The second account is only needed for
the A + B flows. In PostHog, turn on the feature flags for both accounts so
everything gets tested.

The flows clean up after themselves: they delete the lists, chats and
exchange they make, and unfriend the two accounts at the end.

## Running it on GitHub (no setup on your PC)

1. In GitHub: **Settings → Environments → production → Add environment
   secret**: `E2E_EMAIL` and `E2E_PASSWORD` with the first test account's
   sign-in, and `E2E_EMAIL_2` and `E2E_PASSWORD_2` with the second's.
2. **Actions → UI tests (Android emulator) → Run workflow**. You can change
   how much random testing it does (the defaults are 5 rounds of 2,000
   events) and tick **Also test the paid features**.
3. It takes about 1 to 1.5 hours with both test accounts: about 25 minutes
   to build the app, 45 for the flows, then the random testing. When it
   finishes, download **e2e-results** at the bottom of the run's page:
   - `maestro/`: a screenshot of every step, and `report.xml`. A failed
     step's screenshot is in `<run>/<flow>/screenshots/`, with the text on
     screen in `screen-hierarchy/`. These, and the result of each flow, are
     also printed in the job's log, so a look there is often enough.
   - `monkey/summary.txt`: crashes, freezes and JavaScript errors per
     round, plus a seed. Enter that seed when running again to replay the
     same random taps.
   - `monkey/round-N-logcat.txt`: the phone's full log for each round

The build is a release build of the branch you run it on, with the app
settings from expo.dev's "production" variables (so it talks to the real
Supabase project). Over-the-air updates are off in it (`E2E=1` in
`app.config.js`), so it tests exactly that branch's code. It sends
analytics to PostHog like the real app does (PostHog also decides which
features the account sees), so filter the test account out of PostHog
dashboards if its events get in the way. It doesn't report to Sentry.

If every flow fails at its first step, look at the failure screenshot:
a slow emulator sometimes shows "Pixel Launcher isn't responding" on top
of everything. The flows tap "Wait" on that box and the runner turns these
boxes off, but run it again if one still gets through.

## Running it on your PC

You need Java 17 and Maestro (`https://maestro.mobile.dev`: on Windows,
download the zip from its GitHub releases and add its `bin` folder to
PATH), an emulator running (`launch-emulators.bat`) and the app installed.
Any build works; for a release build like CI's:

```
set E2E=1
npx expo run:android --variant release
```

Then, from the project folder:

```
maestro test .maestro --exclude-tags paid -e E2E_EMAIL=you+e2e@gmail.com -e E2E_PASSWORD=... -e E2E_EMAIL_2=you+e2e2@gmail.com -e E2E_PASSWORD_2=...
maestro test .maestro/flows/lists-and-items.yaml -e E2E_EMAIL=... -e E2E_PASSWORD=...
maestro test .maestro --include-tags signed-out
maestro studio
```

`maestro studio` opens a browser window where you can click on the app's
screen to write new steps.

The monkey script is bash (Git Bash on Windows works):

```
E2E_EMAIL=... E2E_PASSWORD=... scripts/e2e/monkey.sh 2000 5
```

Or plain adb, with no sign-in:
`adb shell monkey -p com.brodiepasker.giftlistapp --throttle 200 -v 2000`.

## Adding to the flows

Each file in `.maestro/flows/` is one journey; `.maestro/subflows/` holds
shared steps (opening the app, signing in, closing pop-ups). Find things on
screen by their text, or better by a `testID` in the code
(`tapOn: { id: "list-tools-toggle" }`). Text is matched as a whole (a
regular expression), so `"Lists"` doesn't match "My Lists". Start a signed-in flow with `runFlow: ../subflows/as-account-a.yaml` (or
`as-account-b.yaml`), so it doesn't matter who the flow before left signed
in. Add new flows to `flowsOrder` in `.maestro/config.yaml` and tag them
`signed-out`, `signed-in`, `two-accounts` or `paid`. Check the syntax with `maestro check-syntax .maestro/flows/*.yaml`.

Steps that cost money are only in `paid-features.yaml`: **Find Online**
and link auto-fill each use a paid web search (and the account's 20 a
day); Refine and compare prices use AI and search credit.
