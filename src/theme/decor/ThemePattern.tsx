/**
 * ThemePattern.tsx
 *
 * A faint repeating pattern (snowflakes, hearts, dots) that fills its parent,
 * drawn behind a screen's content. Put it as the first child of a screen's
 * root view; cards and rows above it stay opaque, so it only shows in the
 * gaps. Renders nothing when the current theme has no pattern.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Circle, Defs, G, Line, Path, Pattern, Rect } from 'react-native-svg';
import { WEB_FILL } from './webFill';
import { PatternKind } from '../palettes';
import { useAppTheme } from '../ThemeContext';

const TILE = 56;

/** One shape centred on (0, 0), roughly 14 px across. */
const Shape = ({ kind, color }: { kind: PatternKind; color: string }) => {
  switch (kind) {
    case 'snowflakes':
      return (
        <G stroke={color} strokeWidth={1.6} strokeLinecap="round">
          <Line x1={0} y1={-7} x2={0} y2={7} />
          <Line x1={-6} y1={-3.5} x2={6} y2={3.5} />
          <Line x1={-6} y1={3.5} x2={6} y2={-3.5} />
        </G>
      );
    case 'hearts':
      return (
        <Path
          d="M0 6 C-7 1 -7 -5 -3.5 -5.5 C-1.5 -5.8 0 -4 0 -3 C0 -4 1.5 -5.8 3.5 -5.5 C7 -5 7 1 0 6 Z"
          fill={color}
        />
      );
    case 'dots':
    default:
      return <Circle cx={0} cy={0} r={2.5} fill={color} />;
  }
};

let nextId = 0;

/** Faint repeating seasonal shapes behind a screen's content. */
export const ThemePattern = () => {
  const { decor } = useAppTheme();
  const [id] = React.useState(() => `themePattern${nextId++}`);
  const p = decor.pattern;
  if (!p) return null;
  return (
    <Svg {...WEB_FILL} style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <Pattern id={id} x="0" y="0" width={TILE} height={TILE} patternUnits="userSpaceOnUse">
          {/* Two offset shapes per tile so the pattern doesn't look like a grid. */}
          <G transform={`translate(${TILE * 0.25} ${TILE * 0.25})`}>
            <Shape kind={p.kind} color={p.color} />
          </G>
          <G transform={`translate(${TILE * 0.75} ${TILE * 0.75}) scale(0.7)`}>
            <Shape kind={p.kind} color={p.color} />
          </G>
        </Pattern>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} opacity={p.opacity} />
    </Svg>
  );
};
