/**
 * pointer.ts
 *
 * Whether the app is running in a browser driven by a mouse or trackpad (a
 * computer), as opposed to a phone app or a phone's browser. Swipe gestures
 * don't work with a mouse, so swipe-only actions offer a button there.
 */
import { Platform } from 'react-native';

/** True in the web version on a device with a mouse or trackpad that can hover. */
export const hasMousePointer = (): boolean =>
  Platform.OS === 'web' &&
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(hover: hover) and (pointer: fine)').matches;
