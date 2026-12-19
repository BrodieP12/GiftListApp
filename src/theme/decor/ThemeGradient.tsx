/**
 * ThemeGradient.tsx
 *
 * Fills its parent with the current theme's gradient (from `tokens.json`
 * decor). Renders nothing when the theme has no gradient. Drawn with
 * react-native-svg so it ships over the air without a new native module.
 */
import React from 'react';
import { StyleSheet, StyleProp, ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { WEB_FILL } from './webFill';
import { GradientDecor } from '../palettes';
import { useAppTheme } from '../ThemeContext';
import { gradientVector } from './gradientVector';

/** Props for `ThemeGradient`. */
interface Props {
  /** Defaults to the current theme's gradient. */
  gradient?: GradientDecor;
  style?: StyleProp<ViewStyle>;
}

let nextId = 0;

/** Fills its area with the theme's (or the given) gradient. */
export const ThemeGradient = ({ gradient, style }: Props) => {
  const { decor } = useAppTheme();
  const g = gradient ?? decor.gradient;
  // Unique per instance: several gradients can be on screen at once.
  const [id] = React.useState(() => `themeGradient${nextId++}`);
  if (!g) return null;
  const v = gradientVector(g.angle);
  return (
    <Svg {...WEB_FILL} style={[StyleSheet.absoluteFill, style]} pointerEvents="none">
      <Defs>
        <LinearGradient id={id} x1={v.x1} y1={v.y1} x2={v.x2} y2={v.y2}>
          <Stop offset="0" stopColor={g.from} />
          <Stop offset="1" stopColor={g.to} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
};
