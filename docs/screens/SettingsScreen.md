# `src/screens/SettingsScreen.tsx`

Profile → **Settings** (the Settings button, or the gear at the top right of
the Profile screen). A two-column grid of tiles; tapping one opens that
settings page.

| Tile | Route | Shown |
|---|---|---|
| Store Preferences | `AccountSettings` | Always |
| Appearance | `AppearanceSettings` | Always |
| Notifications | `NotificationSettings` | Only with the `notifications` feature flag |

**Adding a settings page:** register the screen in `ProfileStack`
(`AppNavigator.tsx`), add its route to the list that hides the tab bar there,
and add an entry to `SETTINGS_TILES` (route, title, short description, a
FontAwesome 5 icon, and optionally `visible` for a feature flag). The grid
wraps, so any number of tiles works.

Tests: `src/screens/SettingsScreen.test.tsx`.
