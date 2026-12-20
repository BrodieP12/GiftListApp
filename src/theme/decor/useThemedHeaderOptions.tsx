/**
 * useThemedHeaderOptions.tsx
 *
 * Stack-navigator `screenOptions` that paint the header with the current
 * theme's gradient (e.g. the Christmas red), with the gradient's text color
 * (white by default) for the title and back button. Returns `{}` when the theme has no gradient, so headers keep the
 * normal navigation-theme look.
 */
import React, { useMemo } from 'react';
import { Platform, StatusBar, View } from 'react-native';
import type { StackNavigationOptions } from '@react-navigation/stack';
import { useAppTheme } from '../ThemeContext';
import { ThemeGradient } from './ThemeGradient';

/** Whether a hex color is light enough to need dark text/icons on it. */
export const isLightColor = (hex: string) => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const yiq = (((n >> 16) & 255) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000;
  return yiq >= 160;
};

/** Header background drawn with the theme gradient. */
const GradientHeader = ({ textColor }: { textColor: string }) => (
  <View style={{ flex: 1 }}>
    {/* Status-bar icons to match the header text. Unmounts with the header,
        so header-less screens (Login) keep the normal style. */}
    <StatusBar barStyle={isLightColor(textColor) ? 'light-content' : 'dark-content'} />
    <ThemeGradient />
  </View>
);

/**
 * Web only: keeps every screen scrolling inside its own box. When a screen
 * fills the whole browser window (no tab bar, as on Settings or Login),
 * React Navigation's stack otherwise lets it grow taller than the window and
 * leaves the scrolling to the page, which public/index.html turns off
 * (`body { overflow: hidden }`), so the bottom of the screen was cut off and
 * couldn't be reached.
 */
export const WEB_CARD_STYLE = Platform.OS === 'web' ? { flex: 1, overflow: 'hidden' as const } : undefined;

/** Stack header options matching the current theme, with a gradient when it has one. */
export const useThemedHeaderOptions = (): StackNavigationOptions => {
  const { decor, colors } = useAppTheme();
  const hasGradient = !!decor.gradient;
  const textColor = decor.gradient?.text ?? colors.onPrimary;
  return useMemo(
    () =>
      hasGradient
        ? {
            cardStyle: WEB_CARD_STYLE,
            headerBackground: () => <GradientHeader textColor={textColor} />,
            headerTintColor: textColor,
            headerTitleStyle: { color: textColor },
          }
        : { cardStyle: WEB_CARD_STYLE },
    [hasGradient, textColor],
  );
};
