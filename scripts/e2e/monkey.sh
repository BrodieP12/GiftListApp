#!/usr/bin/env bash
# Random "monkey" testing: thousands of random taps, swipes and key presses
# inside the app, looking for crashes and freezes (ANRs). See
# docs/E2E_TESTING.md.
#
# Needs: adb with one emulator or phone connected and the app installed.
# Signs in to the test account before each round (the monkey may log out),
# so set E2E_EMAIL and E2E_PASSWORD; without them it taps around signed out.
#
#   scripts/e2e/monkey.sh [events per round] [rounds] [seed]
#
# Use a TEST ACCOUNT ONLY: the monkey taps anything, so it may delete or
# rename lists and change settings on the account it is signed in to.
#
# Writes to e2e-results/monkey/ and exits 1 if the app crashed or froze.
set -uo pipefail

PACKAGE=com.brodiepasker.giftlistapp
EVENTS=${1:-2000}
ROUNDS=${2:-5}
SEED=${3:-$RANDOM}
OUT=${E2E_OUT:-e2e-results}/monkey
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p "$OUT"

maestro_env=()
if [ -n "${E2E_EMAIL:-}" ] && [ -n "${E2E_PASSWORD:-}" ]; then
  maestro_env=(-e "E2E_EMAIL=$E2E_EMAIL" -e "E2E_PASSWORD=$E2E_PASSWORD")
else
  echo "No E2E_EMAIL/E2E_PASSWORD: the monkey will only see the signed-out screens."
fi

crashes=0
freezes=0
aborted=0
echo "Monkey: $ROUNDS rounds of $EVENTS events, seed $SEED" | tee "$OUT/summary.txt"

for round in $(seq 1 "$ROUNDS"); do
  round_seed=$((SEED + round))
  echo "--- Round $round (seed $round_seed)" | tee -a "$OUT/summary.txt"

  if [ ${#maestro_env[@]} -gt 0 ] && command -v maestro >/dev/null; then
    maestro test "${maestro_env[@]}" "$ROOT/.maestro/monkey-setup.yaml" >"$OUT/round-$round-setup.log" 2>&1 \
      || echo "  (couldn't sign in before this round; see round-$round-setup.log)" | tee -a "$OUT/summary.txt"
  else
    adb shell monkey -p "$PACKAGE" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
    sleep 5
  fi

  adb logcat -c
  # Mostly taps and swipes; a few back/home presses (syskeys) and app
  # switches, so it gets out of dead ends and back into the app. The
  # percentages must add up to exactly 100, or the monkey refuses to start.
  adb shell monkey -p "$PACKAGE" -s "$round_seed" \
    --throttle 200 \
    --pct-touch 60 --pct-motion 25 --pct-nav 5 --pct-majornav 5 \
    --pct-syskeys 3 --pct-appswitch 2 --pct-anyevent 0 --pct-trackball 0 \
    --pct-flip 0 --pct-pinchzoom 0 --pct-rotation 0 --pct-permission 0 \
    --ignore-security-exceptions --monitor-native-crashes \
    -v -v "$EVENTS" >"$OUT/round-$round-monkey.log" 2>&1
  adb logcat -d -v time >"$OUT/round-$round-logcat.txt" 2>&1
  adb exec-out screencap -p >"$OUT/round-$round-end.png" 2>/dev/null

  if grep -q "// CRASH: $PACKAGE" "$OUT/round-$round-monkey.log" \
     || grep -A3 "FATAL EXCEPTION" "$OUT/round-$round-logcat.txt" | grep -q "Process: $PACKAGE"; then
    crashes=$((crashes + 1))
    echo "  CRASH in round $round" | tee -a "$OUT/summary.txt"
    grep -A25 "// CRASH\|FATAL EXCEPTION" "$OUT/round-$round-monkey.log" "$OUT/round-$round-logcat.txt" | head -60 >>"$OUT/summary.txt"
  fi
  # The monkey stopping early (before its events ran) would otherwise look
  # like a clean round.
  injected=$(grep -o "Events injected: [0-9]*" "$OUT/round-$round-monkey.log" | grep -o "[0-9]*$" | tail -1)
  echo "  events injected: ${injected:-none}" | tee -a "$OUT/summary.txt"
  if grep -q "Monkey aborted" "$OUT/round-$round-monkey.log" || [ "${injected:-0}" -lt "$EVENTS" ]; then
    aborted=$((aborted + 1))
    echo "  STOPPED EARLY in round $round. End of the monkey's log:" | tee -a "$OUT/summary.txt"
    tail -25 "$OUT/round-$round-monkey.log" | tee -a "$OUT/summary.txt"
  fi
  if grep -q "// NOT RESPONDING: $PACKAGE" "$OUT/round-$round-monkey.log"; then
    freezes=$((freezes + 1))
    echo "  FROZE (ANR) in round $round" | tee -a "$OUT/summary.txt"
  fi
  # JavaScript errors that didn't crash the app are still worth reading.
  grep "ReactNativeJS" "$OUT/round-$round-logcat.txt" | grep -i "error\|exception" | head -20 \
    | sed 's/^/  JS: /' >>"$OUT/summary.txt"
done

echo "Done: $crashes crashing, $freezes freezing, $aborted stopped-early round(s) of $ROUNDS. Seed $SEED repeats this run." | tee -a "$OUT/summary.txt"
[ "$crashes" -eq 0 ] && [ "$freezes" -eq 0 ] && [ "$aborted" -eq 0 ]
