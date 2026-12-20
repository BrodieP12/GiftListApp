/**
 * webFill.ts
 *
 * Size props that make a react-native-svg `<Svg>` fill its box in the web
 * version of the app. In a browser an `<svg>` with no width or height
 * attributes is drawn 300 by 150 px, even when its style stretches it to all
 * four edges, so the themed header gradient and pattern stopped short of the
 * right side and spilled over the screen below. Phones stretch it from the
 * style alone, so there it adds nothing.
 */
import { Platform } from 'react-native';

/** Spread onto an `<Svg>` that should fill its parent: `<Svg {...WEB_FILL} style={StyleSheet.absoluteFill}>`. */
export const WEB_FILL: { width?: string; height?: string } =
  Platform.OS === 'web' ? { width: '100%', height: '100%' } : {};
