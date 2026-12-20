#!/usr/bin/env bash
# Runs the whole automated UI check on a connected emulator or phone:
# installs the APK, runs the Maestro flows (.maestro/), then the monkey
# (scripts/e2e/monkey.sh). Used by .github/workflows/e2e-android.yml; works
# locally too. Results, screenshots and logs go to e2e-results/.
#
#   scripts/e2e/run-on-emulator.sh path/to/app.apk
#
# Optional environment:
#   E2E_EMAIL, E2E_PASSWORD      test account; without them only the
#                                signed-out checks run
#   E2E_EMAIL_2, E2E_PASSWORD_2  second test account, for the flows between
#                                two people (sharing, friends, exchanges)
#   INCLUDE_PAID=1               also run the paid-features flow
#   MONKEY_EVENTS, MONKEY_ROUNDS, MONKEY_SEED (MONKEY_ROUNDS=0 skips it)
#   SKIP_MAESTRO=1
set -uo pipefail

APK=${1:?Usage: run-on-emulator.sh path/to/app.apk}
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
export E2E_OUT=${E2E_OUT:-$ROOT/e2e-results}
mkdir -p "$E2E_OUT/maestro"
export MAESTRO_CLI_NO_ANALYTICS=1

adb wait-for-device
echo "Installing $APK"
adb install -r -g "$APK" || exit 1

status=0

# Don't let Android's "isn't responding" boxes (a slow emulator's home screen
# app shows them) cover the app under test.
adb shell settings put global hide_error_dialogs 1 >/dev/null 2>&1
adb shell settings put secure anr_show_background 0 >/dev/null 2>&1

# A picture in the gallery for the item-photos flow to pick.
adb push "$ROOT/assets/icon.png" /sdcard/Pictures/maestro-test.png >/dev/null 2>&1 \
  && adb shell content call --method scan_volume --uri content://media --arg external_primary >/dev/null 2>&1

if [ "${SKIP_MAESTRO:-0}" != 1 ]; then
  args=(test "$ROOT/.maestro" --format JUNIT --output "$E2E_OUT/maestro/report.xml"
        --test-output-dir "$E2E_OUT/maestro" --debug-output "$E2E_OUT/maestro/debug")
  exclude=()
  if [ -n "${E2E_EMAIL:-}" ] && [ -n "${E2E_PASSWORD:-}" ]; then
    args+=(-e "E2E_EMAIL=$E2E_EMAIL" -e "E2E_PASSWORD=$E2E_PASSWORD")
    if [ -n "${E2E_EMAIL_2:-}" ] && [ -n "${E2E_PASSWORD_2:-}" ]; then
      args+=(-e "E2E_EMAIL_2=$E2E_EMAIL_2" -e "E2E_PASSWORD_2=$E2E_PASSWORD_2")
    else
      echo "::warning::No second test account (E2E_EMAIL_2/E2E_PASSWORD_2): skipping sharing, friends and exchanges."
      exclude+=(two-accounts)
    fi
  else
    echo "::warning::No test account (E2E_EMAIL/E2E_PASSWORD): running only the signed-out checks."
    exclude+=(signed-in)
  fi
  [ "${INCLUDE_PAID:-0}" = 1 ] || exclude+=(paid)
  if [ ${#exclude[@]} -gt 0 ]; then
    args+=(--exclude-tags "$(IFS=,; echo "${exclude[*]}")")
  fi
  echo "Running Maestro flows"
  # From the results folder, so screenshots land there whatever the version.
  (cd "$E2E_OUT/maestro" && maestro "${args[@]}") || { echo "::error::Some Maestro flows failed."; status=1; }
  if [ $status != 0 ]; then
    # What the screen shows now, and the app's recent log, in case a flow
    # couldn't even find the app.
    adb exec-out screencap -p > "$E2E_OUT/maestro/fail-after-maestro.png" 2>/dev/null
    echo "::group::Screen text after Maestro"
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb shell cat /sdcard/ui.xml \
      | grep -o 'text="[^"]*"\|content-desc="[^"]*"\|package="[^"]*"' | grep -v '=""' | sort | uniq -c | head -80
    echo "::endgroup::"
    echo "::group::App log (errors)"
    adb logcat -d -v brief 2>/dev/null | grep -E 'ReactNativeJS|AndroidRuntime|FATAL|E/' | tail -80
    echo "::endgroup::"
  fi
  echo "::group::Maestro output files"
  find "$E2E_OUT/maestro" -type f | sed "s|$E2E_OUT/||" | head -100
  echo "::endgroup::"
fi

if [ "${MONKEY_ROUNDS:-5}" != 0 ]; then
  echo "Running the monkey"
  "$ROOT/scripts/e2e/monkey.sh" "${MONKEY_EVENTS:-2000}" "${MONKEY_ROUNDS:-5}" "${MONKEY_SEED:-$RANDOM}" \
    || { echo "::error::Random testing found a crash or freeze, or the monkey stopped early. See the summary below."; status=1; }
fi

# Maestro's screenshots of failed steps, shrunk and printed into the job log
# as base64 (between BEGIN-/END-SCREENSHOT lines), so they can be read
# without downloading the results.
# Maestro 2 keeps them as <run>/<flow>/screenshots/step-*.png, next to the
# screen's text in screen-hierarchy/; the last one of each flow is where it
# stopped.
for d in "$E2E_OUT"/maestro/*/*/screen-hierarchy; do
  [ -d "$d" ] || continue
  flow=$(basename "$(dirname "$d")")
  for j in "$d"/*.json; do
    echo "::group::Screen text where $flow failed ($(basename "$j" .json))"
    grep -o '"\(text\|accessibilityText\|resource-id\)" *: *"[^"]\+"' "$j" | sed 's/^"//; s/" *: *"/: /; s/"$//' | head -80
    echo "::endgroup::"
  done
done
# Plus the chat composer with the keyboard open, to check it stays visible.
{ find "$E2E_OUT/maestro" -path '*/screenshots/*.png'; find "$E2E_OUT/maestro" -maxdepth 1 -name 'fail-*.png'
  find "$E2E_OUT/maestro" -name '*typing*.png'; } 2>/dev/null \
  | sort | head -30 | while read -r f; do
  name=$(echo "$f" | sed "s|$E2E_OUT/maestro/||; s|^[^/]*/||" | tr -c 'A-Za-z0-9._-' '_')
  echo "::group::Failure screenshot $name"
  echo "BEGIN-SCREENSHOT $name"
  if command -v convert >/dev/null; then
    convert "$f" -resize 360x -quality 55 jpg:- | base64 -w0
  else
    base64 -w0 "$f"
  fi
  echo
  echo "END-SCREENSHOT"
  echo "::endgroup::"
done

# Shown in the job log, so a look there is enough to see what happened.
for f in "$E2E_OUT/maestro/report.xml" "$E2E_OUT/monkey/summary.txt"; do
  [ -f "$f" ] && { echo "===== $f"; cat "$f"; }
done
exit $status
