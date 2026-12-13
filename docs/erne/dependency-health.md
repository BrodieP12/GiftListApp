<!-- ERNE Audit | Generated: 2026-12-13T08:00:00Z | Code: main @ bc6158e | Source hash: ecgn0l | Confidence: high -->

# Dependency health

From `erne audit` (npm registry check, 2026-12-13): 37 packages, 36 healthy, 0 outdated, 0 stale, 1 abandoned.

| Status | Count |
|---|---|
| Healthy | 36 |
| Outdated | 0 |
| Stale | 0 |
| Abandoned | 1 |

## Needs attention

| Package | Current | Last publish | Status | Used in | Recommendation |
|---|---|---|---|---|---|
| `react-native-keyboard-aware-scroll-view` | ^0.9.5 (latest) | 2021-11-04 (5+ yrs) | **abandoned** | `LoginScreen`, `CreateProfile`, `AddItemScreen`, `ResetPasswordScreen`, `SetNewPasswordScreen` | Replace with RN `KeyboardAvoidingView` + `ScrollView`, or `react-native-keyboard-controller`. Abandoned JS-only packages tend to break on RN upgrades. Usage grew from 3 to 5 screens this fortnight |

## Other notes

- `@react-native-async-storage/async-storage` ^2.2.0 is reported healthy on this scan, but 3.x exists. Check
  Expo SDK 54 compatibility with `npx expo install --check` before any major bump.
- `nativewind` ^4.2.3 and `tailwindcss` ^3.4.19 are installed, but only one file uses `className`. Theming now
  goes through `tokens.json` + `createStyles`. Either adopt NativeWind or drop the dependency.
- `expo-updates` ~29.0.20 was added this fortnight for OTA updates.
- `functions/` has its own `package.json` (Firebase), which is not included in this check.

## Core platform versions

| Package | Version |
|---|---|
| `expo` | ~54.0.33 |
| `react-native` | 0.81.5 |
| `react` | 19.1.0 |
| `@react-navigation/native` / `stack` / `bottom-tabs` | ^7.1.28 / ^7.7.1 / ^7.18.18 |
| `@supabase/supabase-js` | ^2.109.0 |
| `expo-updates` | ~29.0.20 |
| `react-native-reanimated` | ~4.3.0 |
| `react-native-gesture-handler` | ~2.28.0 |
| `react-native-svg` | 15.12.1 |
| `@sentry/react-native` | ~7.2.0 |
| `posthog-react-native` | ^4.67.0 |
