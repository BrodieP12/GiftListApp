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

/** The full set of themeable colors every screen/component draws from
 * instead of hardcoding hex values. */
export interface ThemeColors {
  /** Main screen backdrop. */
  background: string;
  /** Layered surfaces: cards, modals, sheets. */
  card: string;
  /** Primary readable text. */
  text: string;
  /** Secondary text (subtitles, captions). */
  textDim: string;
  /** Main brand/action color. */
  primary: string;
  /** Destructive actions (delete, remove). */
  danger: string;
  /** Thin dividers and outlines. */
  border: string;

  /** Text and icons drawn on a saturated fill (primary, danger, success buttons, avatars). */
  onPrimary: string;
  /** Secondary text on a saturated fill (e.g. timestamps in your own chat bubbles). */
  onPrimaryDim: string;
  /** Placeholder text in inputs and unset values. */
  placeholder: string;
  /** Muted fill for chips, input wells, empty image slots and badges. */
  surfaceMuted: string;
  /** Fill for buttons that are disabled or busy. */
  disabled: string;

  /** Positive accents (prices, "bought" markers). */
  success: string;
  /** Text/icons inside a success badge. */
  successText: string;
  /** Background of a success badge. */
  successBg: string;

  /** Text/icons inside a warning or error callout. */
  dangerText: string;
  /** Background of a warning or error callout. */
  dangerBg: string;
  /** Outline of a warning or error callout. */
  dangerBorder: string;

  /** Knob of a Switch. */
  switchThumb: string;
  /** Scrim behind a centered modal. */
  overlay: string;
  /** Heavier scrim behind prompts and bottom sheets. */
  overlayStrong: string;
  /** Near-black backdrop for the full-screen image viewer (dark in every theme). */
  mediaBackdrop: string;
  /** Translucent control (close button) drawn over media. */
  mediaControl: string;
  /** Drop-shadow color. */
  shadow: string;
}

export const lightColors: ThemeColors = {
  background: '#F2F2F7',
  card: '#FFFFFF',
  text: '#333333',
  textDim: '#888888',
  primary: '#007AFF', // Standard iOS Blue
  danger: '#FF3B30',
  border: '#E5E5EA',

  onPrimary: '#FFFFFF',
  onPrimaryDim: 'rgba(255, 255, 255, 0.7)',
  placeholder: '#888888',
  surfaceMuted: '#F0F0F0',
  disabled: '#999999',

  success: '#28A745',
  successText: '#1E8E3E',
  successBg: '#E6F4EA',

  dangerText: '#CC0000',
  dangerBg: '#FFE5E5',
  dangerBorder: 'rgba(204, 0, 0, 0.1)',

  switchThumb: '#FFFFFF',
  overlay: 'rgba(0, 0, 0, 0.5)',
  overlayStrong: 'rgba(0, 0, 0, 0.65)',
  mediaBackdrop: 'rgba(0, 0, 0, 0.94)',
  mediaControl: 'rgba(255, 255, 255, 0.16)',
  shadow: '#000000',
};

export const darkColors: ThemeColors = {
  background: '#000000',
  card: '#1C1C1E',
  text: '#FFFFFF',
  textDim: '#EBEBF5',
  primary: '#0A84FF',
  danger: '#FF453A',
  border: '#38383A',

  onPrimary: '#FFFFFF',
  onPrimaryDim: 'rgba(255, 255, 255, 0.7)',
  placeholder: '#8E8E93',
  surfaceMuted: '#2C2C2E',
  disabled: '#636366',

  success: '#30D158',
  successText: '#81C995',
  successBg: '#1E3A26',

  dangerText: '#FF8888',
  dangerBg: '#4A1C1C',
  dangerBorder: 'rgba(255, 136, 136, 0.2)',

  switchThumb: '#FFFFFF',
  overlay: 'rgba(0, 0, 0, 0.5)',
  overlayStrong: 'rgba(0, 0, 0, 0.65)',
  mediaBackdrop: 'rgba(0, 0, 0, 0.94)',
  mediaControl: 'rgba(255, 255, 255, 0.16)',
  shadow: '#000000',
};

interface ThemeContextProps {
  isDark: boolean;
  colors: ThemeColors;
  /** The seasonal theme currently layered on, or null for the regular theme. */
  season: Season | null;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextProps>({
  isDark: false,
  colors: lightColors,
  season: null,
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

  const colors = useMemo<ThemeColors>(() => {
    const base = isDark ? darkColors : lightColors;
    if (!season) return base;
    return { ...base, ...(isDark ? season.dark : season.light) };
  }, [isDark, season]);

  return (
    <ThemeContext.Provider value={{ isDark, colors, season, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
};

/**
 * Hook to access the current theme colors and toggle functions.
 */
export const useAppTheme = () => useContext(ThemeContext);
