# `src/screens/AppearanceSettingsScreen.tsx`

Profile → Settings → **Appearance**. Lets the user choose how the app looks on this phone.
Changes apply immediately; there's no Save button.

| Card | Control | Notes |
|---|---|---|
| Light or dark mode | System / Light / Dark segmented control | Subtext says whether it's following the phone (and what the phone is set to) or pinned |
| Seasonal themes | Switch | Subtext names today's season if there is one |
| ↳ Animations (inside the Seasonal themes card) | Switch | Only shown while seasonal themes are on. Greyed out, shown as off and disabled while the phone's Reduce Motion is on, with the subtext "Reduced motion is on in your phone's settings." |

The settings live in `ThemeContext` (`appearance`, `setColorMode`,
`setSeasonalThemes`, `setThemedAnimations`); see
[ThemeContext.md](../theme/ThemeContext.md#appearance-settings-srcthemeappearancesettingsts).
The route is `AppearanceSettings` in the Profile stack, and the tab bar is
hidden on it like the other settings screens.

Tests: `src/theme/appearance.test.tsx`.
