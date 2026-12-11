# `src/theme/ThemeContext.tsx`

## 1. Overview & Role
This file handles the global theming configuration for the app. It provides colors for light and dark modes, and automatically toggles between them by listening to the mobile operating system's system-level theme preferences. Components can consume this context to ensure they are using standard, unified colors.

## 2. Imports & Dependencies
- `React`, `createContext`, `useContext`, `useState`, `useEffect`: Standard React tools for Context and state management.
- `useColorScheme`: Hook from `react-native` that checks whether the user's phone is currently set to dark mode or light mode globally.

## 3. Data Structures / Interfaces

### `ThemeColors`
A precise dictionary of color roles used throughout the app.
- `background`: Main app backdrop.
- `card`: Background for layered elements like cards or modals.
- `text`: Primary readable text.
- `textDim`: Secondary, less prominent text (like subtitles).
- `primary`: The main brand/action color (e.g., a blue button).
- `danger`: Color used for destructive actions like delete.
- `border`: Color for thin divider lines.
- `onPrimary` / `onPrimaryDim`: Text and icons drawn on a saturated fill (primary/danger buttons, avatars, your own chat bubbles).
- `placeholder`: Input placeholder text and unset values.
- `surfaceMuted`: Muted fill for chips, input wells, empty image slots.
- `disabled`: Fill for disabled or busy buttons.
- `success` / `successText` / `successBg`: Positive accents and success badges.
- `dangerText` / `dangerBg` / `dangerBorder`: Warning and error callouts.
- `switchThumb`: Knob of a `Switch`.
- `overlay` / `overlayStrong`: Scrims behind modals and bottom sheets.
- `mediaBackdrop` / `mediaControl`: Full-screen image viewer (stays dark in every theme).
- `shadow`: Drop-shadow color.

Components should not hardcode hex/rgba values; add a role here instead. The only exceptions are `ProfileImage` (picks black or white text by computing contrast against a generated avatar color) and `ErrorBoundary`, which sits outside `ThemeProvider` and reads `darkColors` directly.

### `lightColors` & `darkColors`
Two exported constant objects adhering to `ThemeColors` containing specific hex codes (e.g., `#FFFFFF`, `#000000`, `#007AFF`).

### `ThemeContextProps`
- `isDark`: boolean representing if dark mode is active.
- `colors`: The current active `ThemeColors` object.
- `season`: the seasonal theme layered on now, or `null` (no season today, or the user turned seasonal themes off).
- `currentSeason`: today's season whether or not seasonal themes are on (used by the Appearance screen).
- `decor`: gradient, pattern and falling effect for the current theme.
- `appearance`: the user's saved settings: `{ colorMode, seasonalThemes, themedAnimations }`.
- `setColorMode('system' | 'light' | 'dark')`, `setSeasonalThemes(bool)`, `setThemedAnimations(bool)`: change and save one setting.
- `toggleTheme`: switches to the opposite of what's showing (saved as `light` or `dark`).

## 4. Deep-Dive: Methods & Functions

### `ThemeProvider`
- **Signature**: `export const ThemeProvider: React.FC<{ children: React.ReactNode }>`
- **Purpose**: Wraps the root app component to inject theming properties downward.
- **Step-by-Step Logic**:
  1. Calls `useColorScheme()` to get the OS-level preference.
  2. Initializes `isDark` state, defaulting to true if the OS is in 'dark' mode.
  3. Sets up a `useEffect` that listens for changes to `systemColorScheme`. If the user changes their phone settings while the app is open, `isDark` updates instantly.
  4. Defines `toggleTheme`, which flips the `isDark` boolean.
  5. Determines `colors` dynamically: if `isDark` is true, use `darkColors`, otherwise `lightColors`.
  6. Renders `ThemeContext.Provider` passing down the values.
- **Error Handling**: N/A, very safe operations.
- **Modification Guide**: To add a new color, e.g., "success" for green checkmarks, you must add `success: string` to the `ThemeColors` interface, then add a green hex code to both `lightColors` and `darkColors`.

### `useAppTheme`
- **Signature**: `export const useAppTheme = () => useContext(ThemeContext)`
- **Purpose**: Custom hook enabling any child component to read the current colors.
- **Step-by-Step Logic**:
  1. Returns `useContext(ThemeContext)`.
- **Error Handling**: Does not throw an error if used outside a provider, but will default to the initial context values (light mode).
- **Modification Guide**: Safe to use as-is.

## 5. Code Examples
```tsx
import { useAppTheme } from '../theme/ThemeContext';

const MyButton = () => {
  const { colors, isDark } = useAppTheme();

  return (
    <View style={{ backgroundColor: colors.background, borderColor: colors.border }}>
      <Text style={{ color: colors.primary }}>
        {isDark ? 'Dark Mode Active' : 'Light Mode Active'}
      </Text>
    </View>
  );
};
```

## 6. Data Flow Diagram
```mermaid
flowchart TD
    A[OS Theme Setting] -->|read by| B[useColorScheme]
    B --> C[ThemeProvider]
    C -->|calculates| D[isDark, colors]
    D --> E{ThemeContext}
    E -->|provided via| F(useAppTheme)
    F --> G[Components]
    C -.->|toggleTheme| E
```

## Where the values live

All colors and decorations are in `src/theme/tokens.json`, read through
`src/theme/palettes.ts`. Edit them there, or in Figma and import them (see
[Figma.md](./Figma.md)). `ThemeContext.tsx` still exports `ThemeColors`,
`lightColors` and `darkColors`.

## Seasonal themes (`src/theme/seasons.ts`)

A seasonal theme is layered on top of light/dark automatically by date, unless the user has turned seasonal themes off (see *Appearance settings* below):

| Season | Dates (inclusive) | Accent | Header gradient | Pattern | Falling effect |
|---|---|---|---|---|---|
| Valentine's Day | Feb 1 – Feb 14 | Rose | Pink | Hearts | Hearts |
| Halloween | Oct 15 – Oct 31 | Pumpkin orange | Orange → brown | Dots | Leaves |
| Christmas & holidays | Dec 1 – Dec 31 | Evergreen | Christmas red | Snowflakes | Snow |

Any other date uses the regular palette with no decorations. A season
overrides only the colors it lists in `tokens.json`; its decorations replace
the regular theme's (normally none).

- **When it changes:** the season is chosen at launch and re-checked every time the app returns to the foreground (`AppState` → `active`).
- **Reading it:** `useAppTheme().season` is the active season or `null`; `useAppTheme().decor` holds the current gradient, pattern and effect.
- **Adding a season:** add its dates to `SEASON_DATES` and its values to `tokens.json` under `seasons.<id>` (a test checks they match).
- **Previewing:** set `EXPO_PUBLIC_THEME_SEASON=halloween` (or any season id) to force a season, or `none` to force the regular theme.

## Decorations (`src/theme/decor/`)

| Piece | Where it shows | Notes |
|---|---|---|
| `useThemedHeaderOptions` + `ThemeGradient` | Every stack header | Gradient behind the header; title, back button and status bar use `gradient.text` |
| `ThemePattern` | Behind Dashboard, List Detail, Friends, Messages | Faint repeating SVG shapes; cards stay opaque on top |
| `SeasonalEffect` | Over the whole app (mounted in `App.tsx`) | Snow/hearts/leaves drifting down. Never blocks touches. Hidden when the user turned off themed animations, Reduce Motion is on, or the app is in the background |

All three use `react-native-svg` and React Native's built-in `Animated`
(native driver), so changes ship over the air. Add `<ThemePattern />` as
the first child of another screen's root view to give it the pattern.

## Appearance settings (`src/theme/appearanceSettings.ts`)

Profile → Settings → **Appearance** (`AppearanceSettingsScreen`) has three settings. Each
applies at once and is saved on the phone in AsyncStorage under
`@giftlist_appearance_settings`, so it isn't synced between phones and stays
after signing out.

| Setting | Values (default first) | Effect |
|---|---|---|
| `colorMode` | `system`, `light`, `dark` | `system` follows the phone's light/dark setting live; the others pin the app |
| `seasonalThemes` | `true`, `false` | Off: `season` is `null`, so the regular colors and no decorations |
| `themedAnimations` | `true`, `false` | Off: `SeasonalEffect` renders nothing |

`colorMode` and `seasonalThemes` are independent: each season has light and
dark variants, so any combination works. The phone's Reduce Motion setting
(`useReduceMotion`) always hides the falling effect; while it's on, the
Appearance screen greys out the animations switch (a sub-setting under
Seasonal themes, shown only while they're on), shows it as off and says
"Reduced motion is on in your phone's settings." The user's saved choice is
kept and applies again if Reduce Motion is turned off.

Saved values are read with `normalizeAppearance`, so a missing or damaged
value falls back to the defaults.
