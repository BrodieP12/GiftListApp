/**
 * palettes.ts
 *
 * Typed access to `tokens.json`, the single source of every theme value: the
 * regular light/dark palettes plus each season's color overrides and
 * decorations (gradient, pattern, falling effect). The same file is read by
 * the Figma plugin build (`figma/theme-plugin`) and written by the Figma
 * import script (`scripts/import-figma-theme.js`), so designs and code stay in
 * step. Edit values in tokens.json (or in Figma, then import), not here.
 */
import rawTokens from './tokens.json';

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

/** Names of every color role, in a stable order. */
export type ColorRole = keyof ThemeColors;

/** Background gradient for headers. `angle` is in degrees, CSS-style:
 * 0 runs bottom-to-top, 90 left-to-right, 135 top-left to bottom-right. */
export interface GradientDecor {
  from: string;
  to: string;
  angle: number;
  /** Title and back-button color on the gradient; defaults to `onPrimary`. */
  text?: string;
}

/** Shapes a background pattern can use. */
export type PatternKind = 'snowflakes' | 'hearts' | 'dots';

/** Faint repeating shapes drawn behind a screen's content. */
export interface PatternDecor {
  kind: PatternKind;
  color: string;
  /** 0-1; keep it low (around 0.05) so text stays readable. */
  opacity: number;
}

/** Shapes a falling effect can use. */
export type EffectKind = 'snow' | 'hearts' | 'leaves';

/** Shapes drifting down over the whole app. */
export interface EffectDecor {
  kind: EffectKind;
  color: string;
  /** How many shapes are on screen at once (capped at 40). */
  count: number;
  /** 1 is a gentle fall (about 12 s top to bottom); 2 is twice as fast. */
  speed: number;
}

/** Optional decorations for one theme in one appearance (light or dark). */
export interface ThemeDecor {
  gradient?: GradientDecor;
  pattern?: PatternDecor;
  effect?: EffectDecor;
}

/** One theme in one appearance. Seasons list only the colors they change. */
export interface ThemeModeTokens<C> {
  colors: C;
  decor: ThemeDecor;
}

/** Every theme's colors and decorations, as stored in tokens.json. */
export interface ThemeTokens {
  regular: { light: ThemeModeTokens<ThemeColors>; dark: ThemeModeTokens<ThemeColors> };
  seasons: Record<
    string,
    { light: ThemeModeTokens<Partial<ThemeColors>>; dark: ThemeModeTokens<Partial<ThemeColors>> }
  >;
}

export const tokens = rawTokens as ThemeTokens;

export const lightColors: ThemeColors = tokens.regular.light.colors;
export const darkColors: ThemeColors = tokens.regular.dark.colors;

/** Decorations for the regular (non-seasonal) theme; usually none. */
export const regularDecor = {
  light: tokens.regular.light.decor,
  dark: tokens.regular.dark.decor,
};
