/**
 * ThemeContext.tsx
 *
 * Defines the app's light/dark color palettes and exposes them via a React
 * context so any component can read the current theme's colors
 * (`useAppTheme().colors`) and know whether dark mode is active
 * (`useAppTheme().isDark`), without prop-drilling. Also used by
 * `AppNavigator.tsx` to build a matching react-navigation theme so native
 * navigation chrome (headers, tab bar) stays visually consistent with the
 * rest of the app.
 *
 * On top of light/dark, a seasonal theme (see `seasons.ts`) is layered on
 * automatically by date, e.g. evergreen accents through December.
 */
import React, { createContext, useContext, useState, useEffect, useRef, useMemo } from 'react';
import { AppState, useColorScheme } from 'react-native';
import { getActiveSeason, Season } from './seasons';
import { lightColors, darkColors, regularDecor, ThemeColors, ThemeDecor } from './palettes';

export type { ThemeColors, ThemeDecor } from './palettes';
export { lightColors, darkColors } from './palettes';

interface ThemeContextProps {
  isDark: boolean;
  colors: ThemeColors;
  /** The seasonal theme currently layered on, or null for the regular theme. */
  season: Season | null;
  /** Gradient/pattern/falling effect for the current theme; empty when none. */
  decor: ThemeDecor;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextProps>({
  isDark: false,
  colors: lightColors,
  season: null,
  decor: {},
  toggleTheme: () => {},
});

/**
 * Provides application-wide colors and handles light/dark mode transitions based on system preferences.
 */
export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Initializes from the OS-level color scheme (light/dark) on first
  // render...
  const systemColorScheme = useColorScheme();
  const [isDark, setIsDark] = useState(systemColorScheme === 'dark');

  // Tracks whether the user has manually overridden the theme via
  // `toggleTheme`. Once set, the system-scheme sync effect below backs off
  // and leaves the user's choice alone for the rest of the session.
  const userOverride = useRef(false);

  // ...and keeps following it afterward: if the user changes their device's
  // system theme while the app is open, `isDark` updates to match — unless
  // the user has manually picked a theme via `toggleTheme`, in which case
  // their choice takes precedence over further system changes.
  useEffect(() => {
    if (userOverride.current) return;
    setIsDark(systemColorScheme === 'dark');
  }, [systemColorScheme]);

  // Lets a component (e.g. a settings screen) manually flip the theme,
  // independent of the system setting. Marks the override flag so the
  // effect above stops re-syncing to the OS theme afterward.
  const toggleTheme = () => {
    userOverride.current = true;
    setIsDark(prev => !prev);
  };

  // Picks the seasonal theme for today, and checks again whenever the app
  // comes back to the foreground, so a season starts or ends without the
  // user having to restart the app.
  const [season, setSeason] = useState<Season | null>(() => getActiveSeason());
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') return;
      const next = getActiveSeason();
      setSeason(prev => (prev?.id === next?.id ? prev : next));
    });
    return () => sub.remove();
  }, []);

  // A season changes only the colors it lists; its decorations replace the
  // regular theme's (which are usually none).
  const { colors, decor } = useMemo(() => {
    const base = isDark ? darkColors : lightColors;
    const appearance = isDark ? 'dark' : 'light';
    if (!season) return { colors: base, decor: regularDecor[appearance] };
    const seasonal = season[appearance];
    return { colors: { ...base, ...seasonal.colors } as ThemeColors, decor: seasonal.decor };
  }, [isDark, season]);

  return (
    <ThemeContext.Provider value={{ isDark, colors, season, decor, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
};

/**
 * Hook to access the current theme colors and toggle functions.
 */
export const useAppTheme = () => useContext(ThemeContext);
