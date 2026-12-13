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
 *
 * The user's appearance settings (Profile → Settings → Appearance, saved by
 * `appearanceSettings.ts`) decide both independently: `colorMode` picks
 * light, dark or the phone's setting, and `seasonalThemes` turns the seasonal
 * layer on or off. `themedAnimations` is read by `SeasonalEffect`.
 */
import React, { createContext, useCallback, useContext, useState, useEffect, useRef, useMemo } from 'react';
import { AppState, useColorScheme } from 'react-native';
import { getActiveSeason, Season } from './seasons';
import { lightColors, darkColors, regularDecor, ThemeColors, ThemeDecor } from './palettes';
import {
  AppearanceSettings,
  ColorMode,
  DEFAULT_APPEARANCE,
  loadAppearance,
  saveAppearance,
} from './appearanceSettings';

export type { ThemeColors, ThemeDecor } from './palettes';
export { lightColors, darkColors } from './palettes';
export type { AppearanceSettings, ColorMode } from './appearanceSettings';

/** What `useAppTheme` returns. */
interface ThemeContextProps {
  isDark: boolean;
  colors: ThemeColors;
  /** The seasonal theme currently layered on, or null (none today, or turned off). */
  season: Season | null;
  /** Today's season whether or not the user has seasonal themes on. */
  currentSeason: Season | null;
  /** Gradient/pattern/falling effect for the current theme; empty when none. */
  decor: ThemeDecor;
  /** The user's saved appearance settings. */
  appearance: AppearanceSettings;
  setColorMode: (mode: ColorMode) => void;
  setSeasonalThemes: (enabled: boolean) => void;
  setThemedAnimations: (enabled: boolean) => void;
  /** Switches to the opposite of what's showing and remembers it. */
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextProps>({
  isDark: false,
  colors: lightColors,
  season: null,
  currentSeason: null,
  decor: {},
  appearance: DEFAULT_APPEARANCE,
  setColorMode: () => {},
  setSeasonalThemes: () => {},
  setThemedAnimations: () => {},
  toggleTheme: () => {},
});

/**
 * Provides application-wide colors, following the user's appearance settings
 * and, in 'system' mode, the phone's light/dark setting.
 */
export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // useColorScheme re-renders when the phone's setting changes while the app
  // is open, so 'system' mode follows it live.
  const systemColorScheme = useColorScheme();

  const [appearance, setAppearance] = useState<AppearanceSettings>(DEFAULT_APPEARANCE);
  const appearanceRef = useRef(appearance);
  // Set once the user changes something, so a slow initial load can't
  // overwrite their choice.
  const changedRef = useRef(false);

  useEffect(() => {
    let mounted = true;
    loadAppearance().then(saved => {
      if (!mounted || changedRef.current) return;
      appearanceRef.current = saved;
      setAppearance(saved);
    });
    return () => {
      mounted = false;
    };
  }, []);

  /** Merges a change into the appearance settings and saves them. */
  const update = useCallback((patch: Partial<AppearanceSettings>) => {
    changedRef.current = true;
    const next = { ...appearanceRef.current, ...patch };
    appearanceRef.current = next;
    setAppearance(next);
    saveAppearance(next);
  }, []);

  /** Sets light, dark or follow-the-system. */
  const setColorMode = useCallback((colorMode: ColorMode) => update({ colorMode }), [update]);
  /** Turns seasonal themes on or off. */
  const setSeasonalThemes = useCallback((seasonalThemes: boolean) => update({ seasonalThemes }), [update]);
  const setThemedAnimations = useCallback(
    (themedAnimations: boolean) => update({ themedAnimations }),
    [update],
  );

  const isDark =
    appearance.colorMode === 'system' ? systemColorScheme === 'dark' : appearance.colorMode === 'dark';

  /** Switches between light and dark. */
  const toggleTheme = useCallback(() => update({ colorMode: isDark ? 'light' : 'dark' }), [update, isDark]);

  // Picks the seasonal theme for today, and checks again whenever the app
  // comes back to the foreground, so a season starts or ends without the
  // user having to restart the app.
  const [currentSeason, setCurrentSeason] = useState<Season | null>(() => getActiveSeason());
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') return;
      const next = getActiveSeason();
      setCurrentSeason(prev => (prev?.id === next?.id ? prev : next));
    });
    return () => sub.remove();
  }, []);

  const season = appearance.seasonalThemes ? currentSeason : null;

  // A season changes only the colors it lists; its decorations replace the
  // regular theme's (which are usually none).
  const { colors, decor } = useMemo(() => {
    const base = isDark ? darkColors : lightColors;
    const mode = isDark ? 'dark' : 'light';
    if (!season) return { colors: base, decor: regularDecor[mode] };
    const seasonal = season[mode];
    return { colors: { ...base, ...seasonal.colors } as ThemeColors, decor: seasonal.decor };
  }, [isDark, season]);

  const value = useMemo(
    () => ({
      isDark,
      colors,
      season,
      currentSeason,
      decor,
      appearance,
      setColorMode,
      setSeasonalThemes,
      setThemedAnimations,
      toggleTheme,
    }),
    [isDark, colors, season, currentSeason, decor, appearance, setColorMode, setSeasonalThemes, setThemedAnimations, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

/**
 * Hook to access the current theme colors and appearance settings.
 */
export const useAppTheme = () => useContext(ThemeContext);
