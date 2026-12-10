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
- `toggleTheme`: A manual override function.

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

## Seasonal themes (`src/theme/seasons.ts`)

There is no theme picker. A seasonal theme is layered on top of light/dark automatically by date:

| Season | Dates (inclusive) | Light primary | Dark primary |
|---|---|---|---|
| Valentine's Day | Feb 1 – Feb 14 | `#D6336C` | `#E0457B` |
| Halloween | Oct 15 – Oct 31 | `#C2410C` | `#EA580C` |
| Holiday season | Dec 1 – Dec 31 | `#1E7B4D` (evergreen) | `#2E8B57` |

Any other date uses the regular palette. Each season overrides only `primary` and, in light mode, a faint `background` tint; every other color comes from the base palette.

- **When it changes:** the season is chosen at launch and re-checked every time the app returns to the foreground (`AppState` → `active`).
- **Reading it:** `useAppTheme().season` is the active `Season` or `null`.
- **Adding a season:** add an entry to `SEASONS` with `start`/`end` month-day (months 1–12; ranges may wrap the new year, e.g. Dec 20 → Jan 5). The first matching entry wins if ranges overlap. Keep white text readable on `primary` (contrast ≥ ~3.5:1).
- **Previewing:** set `EXPO_PUBLIC_THEME_SEASON=halloween` (or any season id) to force a season, or `none` to force the regular theme. Unknown values fall back to the date.
