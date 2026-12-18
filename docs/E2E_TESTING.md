# Automated UI testing (Maestro + monkey)

Two kinds of automated testing drive the real app on an Android emulator or
phone, on top of the unit tests (`npm test`):

| | What it does | Finds |
|---|---|---|
| **Maestro** (`.maestro/`) | Taps through scripted journeys: sign in, make a list, add/search/filter/sort/edit/delete items, every tab and Settings page. Takes a screenshot at each step. | Broken features, and (looking through the screenshots) layout bugs |
| **Monkey** (`scripts/e2e/monkey.sh`) | Thousands of random taps, swipes and key presses, in rounds, signing in again before each. | Crashes and freezes nobody thought to test for |

## You need a test account

Make a separate account in the app (email and password, not Google), for
example `yourname+e2e@gmail.com`. **Never use your real account**: the
monkey taps anything, so it can delete or rename lists, change your
username and settings, and log out. It can't delete the account (that needs
DELETE typed in).

The Maestro flows clean up after themselves: they make and then delete a
list called "Maestro test list".

## Running it on GitHub (no setup on your PC)

1. In GitHub: **Settings → Environments → production → Add environment
   secret**: `E2E_EMAIL` and `E2E_PASSWORD` with the test account's sign-in.
2. **Actions → UI tests (Android emulator) → Run workflow**. You can change
   how much random testing it does; the defaults are 5 rounds of 2,000
   events.
3. It takes about 25-45 minutes (building the app is most of it; faster once the build cache is warm). When it
   finishes, download **e2e-results** at the bottom of the run's page:
   - `maestro/`: a screenshot of every step, and `report.xml`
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
maestro test .maestro -e E2E_EMAIL=you+e2e@gmail.com -e E2E_PASSWORD=...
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
regular expression), so `"Lists"` doesn't match "My Lists". Add new flows
to `flowsOrder` in `.maestro/config.yaml` and tag them `signed-in` or
`signed-out`. Check the syntax with `maestro check-syntax .maestro/flows/*.yaml`.

Steps that cost money are left out on purpose: **Find Online** and link
auto-fill each use a paid web search (and the account's 20 a day).
