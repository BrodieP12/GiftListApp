/**
 * appearanceSettings.ts
 *
 * The user's appearance choices (Profile → Settings → Appearance), saved on this phone in
 * AsyncStorage. They are device settings, not account settings: they don't
 * sync between phones and survive signing out.
 *
 * - `colorMode`: 'system' follows the phone's light/dark setting; 'light' and
 *   'dark' pin the app to one.
 * - `seasonalThemes`: whether seasonal colors and decorations (see seasons.ts)
 *   are layered on. Independent of `colorMode`: each season has a light and a
 *   dark variant.
 * - `themedAnimations`: whether a seasonal theme's falling shapes (snow,
 *   hearts, leaves) are shown. The phone's Reduce Motion setting always wins.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

/** Light, dark, or follow the phone's setting. */
export type ColorMode = 'system' | 'light' | 'dark';

/** The user's appearance choices, saved on the device. */
export interface AppearanceSettings {
  colorMode: ColorMode;
  seasonalThemes: boolean;
  themedAnimations: boolean;
}

/** Appearance before the user changes anything. */
export const DEFAULT_APPEARANCE: AppearanceSettings = {
  colorMode: 'system',
  seasonalThemes: true,
  themedAnimations: true,
};

export const APPEARANCE_STORAGE_KEY = '@giftlist_appearance_settings';

const COLOR_MODES: ColorMode[] = ['system', 'light', 'dark'];

/** Fills in defaults for anything missing or malformed in a stored value. */
export const normalizeAppearance = (raw: unknown): AppearanceSettings => {
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    colorMode: COLOR_MODES.includes(value.colorMode as ColorMode)
      ? (value.colorMode as ColorMode)
      : DEFAULT_APPEARANCE.colorMode,
    seasonalThemes:
      typeof value.seasonalThemes === 'boolean' ? value.seasonalThemes : DEFAULT_APPEARANCE.seasonalThemes,
    themedAnimations:
      typeof value.themedAnimations === 'boolean'
        ? value.themedAnimations
        : DEFAULT_APPEARANCE.themedAnimations,
  };
};

/** Reads the saved settings; defaults if none are saved or they can't be read. */
export const loadAppearance = async (): Promise<AppearanceSettings> => {
  try {
    const stored = await AsyncStorage.getItem(APPEARANCE_STORAGE_KEY);
    return stored ? normalizeAppearance(JSON.parse(stored)) : DEFAULT_APPEARANCE;
  } catch {
    return DEFAULT_APPEARANCE;
  }
};

/** Saves the settings. A failed write only means the choice isn't remembered. */
export const saveAppearance = async (settings: AppearanceSettings): Promise<void> => {
  try {
    await AsyncStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Non-fatal: the setting still applies for this session.
  }
};
