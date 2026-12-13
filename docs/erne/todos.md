<!-- ERNE Audit | Generated: 2026-12-13T08:00:00Z | Code: main @ bc6158e | Source hash: ecgn0l | Confidence: high -->

# TODOs

| Marker | Count |
|---|---|
| TODO | 0 |
| FIXME | 0 |
| HACK | 0 |
| XXX | 0 |

Searched `src/`, `App.tsx`, `functions/src/` and `supabase/functions/`. There are none.

## NOTE comments that describe known debt

| File:line | Note |
|---|---|
| `src/navigation/AppNavigator.tsx:225` | `screenOptions.tabBarLabel` always returns `null`. Its `labels` map is dead code |
| `src/components/common/SmartAdBanner.tsx:3` | The whole component is commented out (Google Mobile Ads not integrated) |

## Debt found while documenting

These are not marked in code.

| Category | Item | Where |
|---|---|---|
| Security | Supabase session stored in unencrypted AsyncStorage | `src/api/supabase.ts:40` |
| Reliability | No request timeouts on Supabase or Edge Function calls | `src/services/*` |
| Navigation typing | `MessagesTab: { screen: string; params?: any }`, cross-tab `as any`, `useRef<any>` nav ref, four `useNavigation<any>()` | `AppNavigator.tsx:83`, `:276`; `FriendsScreen.tsx:145`; Settings/UserProfile/AccountSettings/NotificationSettings screens |
| Stale comments | `UserProfileScreen` header says it never navigates (it opens `Settings`). The `RootNavigator` doc comment omits the recovery branch | `UserProfileScreen.tsx:36-42`, `AppNavigator.tsx:265-272` |
| Layering | Screen queries `supabase` directly instead of going through a service | `ListEditScreen.tsx:119` |
| Duplication | `PostHogProvider` mounted twice | `App.tsx:47`, `AppNavigator.tsx:323` |
| Unused state | `confirmDeleteVisible2` is declared but never shown | `DashboardScreen.tsx:67` |
| Tooling | No ESLint or Prettier config, but `.claude` hooks expect Prettier (and fail) | repo root |
| Dependencies | `react-native-keyboard-aware-scroll-view` is abandoned | Login, CreateProfile, AddItem, ResetPassword, SetNewPassword screens |
| Conventions | Rules say NativeWind `className` only. In practice every screen uses `StyleSheet.create` via `createStyles(colors)`, and 1 file uses `className` | `src/**` |
| Settings wiring | Adding a settings page touches three places: `ProfileStack`, `SETTINGS_TILES`, and the hide-tab-bar list | `AppNavigator.tsx:180-195`, `:252-255`; `SettingsScreen.tsx:25` |
