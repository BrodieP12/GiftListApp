/**
 * Motion.tsx
 *
 * Small, quiet animations used across the app so things don't just pop in:
 *
 * - Reveal: slides a block open and closed (height, fade and a few pixels of
 *   drop), pushing what's below it smoothly. For panels, banners and fields
 *   that show and hide.
 * - FadeIn: fades and lifts something in when it first appears, such as a
 *   line that shows up once data has loaded.
 * - RotatingChevron: a chevron that turns as a section opens and closes.
 *
 * All of them skip the animation when the phone's Reduce Motion setting
 * ("Remove animations" on Android) is on.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, LayoutChangeEvent, StyleProp, View, ViewStyle } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { useReduceMotion } from '../../theme/useReduceMotion';

export const MOTION_MS = 220;
const EASE = Easing.bezier(0.2, 0, 0, 1);
const DROP = 8;
/** If a slide hasn't reported finishing by now, snap it to where it should
 * end up. */
const SAFETY_MS = MOTION_MS * 2;

type RevealProps = {
  /** Whether the content is shown. Keep passing children while it closes. */
  visible: boolean;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/**
 * Slides its children open when `visible` turns on and closed when it turns
 * off. Content shown from the start appears without animating. Once open, the
 * block sizes itself, so content that grows or shrinks (chips wrapping, a
 * field appearing) isn't clipped.
 */
export const Reveal = ({ visible, children, style, testID }: RevealProps) => {
  const reduceMotion = useReduceMotion();
  const progress = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const [mounted, setMounted] = useState(visible);
  // Open and finished animating: the block takes its natural height.
  const [settled, setSettled] = useState(visible);
  const [height, setHeight] = useState(0);
  const heightRef = useRef(0);
  const pendingOpen = useRef(false);
  const first = useRef(true);
  const safety = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A slide that never finishes (its content never reports a size, or the
  // animation is cut short) would otherwise leave the block stuck at zero
  // height: open but invisible, as the list's Filter panel was on Android.
  // This puts it in its end state regardless.
  const clearSafety = () => {
    if (safety.current) clearTimeout(safety.current);
    safety.current = null;
  };
  const armSafety = (end: () => void) => {
    clearSafety();
    safety.current = setTimeout(() => {
      safety.current = null;
      end();
    }, SAFETY_MS);
  };
  useEffect(() => clearSafety, []);

  const open = () => {
    pendingOpen.current = false;
    Animated.timing(progress, { toValue: 1, duration: MOTION_MS, easing: EASE, useNativeDriver: false }).start(
      ({ finished }) => {
        if (!finished) return;
        clearSafety();
        setSettled(true);
      }
    );
  };

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    clearSafety();
    if (visible) {
      setMounted(true);
      if (reduceMotion) {
        progress.setValue(1);
        setSettled(true);
        return;
      }
      setSettled(false);
      armSafety(() => {
        pendingOpen.current = false;
        progress.stopAnimation();
        progress.setValue(1);
        setSettled(true);
      });
      // Measured before (reopening): go now. Otherwise wait for the first layout.
      if (heightRef.current > 0) open();
      else pendingOpen.current = true;
    } else {
      pendingOpen.current = false;
      // Never laid out, or animations off: nothing to slide shut.
      if (reduceMotion || heightRef.current === 0) {
        progress.setValue(0);
        setSettled(false);
        setMounted(false);
        return;
      }
      setSettled(false);
      armSafety(() => {
        progress.stopAnimation();
        progress.setValue(0);
        setMounted(false);
      });
      Animated.timing(progress, { toValue: 0, duration: MOTION_MS, easing: EASE, useNativeDriver: false }).start(
        ({ finished }) => {
          if (!finished) return;
          clearSafety();
          setMounted(false);
        }
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const onLayout = (e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    if (h <= 0) return;
    heightRef.current = h;
    setHeight(h);
    if (pendingOpen.current) open();
  };

  if (!mounted) return null;

  const animated = settled
    ? { opacity: 1 }
    : {
        height: progress.interpolate({ inputRange: [0, 1], outputRange: [0, height] }),
        opacity: progress,
        transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [-DROP, 0] }) }],
      };

  return (
    <Animated.View style={[{ overflow: 'hidden' }, animated]} testID={testID}>
      <View onLayout={onLayout} style={style}>
        {children}
      </View>
    </Animated.View>
  );
};

type FadeInProps = {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** How far it rises as it fades in, in points. */
  rise?: number;
  delay?: number;
  testID?: string;
};

/** Fades and lifts its children in when it mounts. */
export const FadeIn = ({ children, style, rise = 4, delay = 0, testID }: FadeInProps) => {
  const reduceMotion = useReduceMotion();
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduceMotion) {
      progress.setValue(1);
      return;
    }
    const anim = Animated.timing(progress, { toValue: 1, duration: MOTION_MS, delay, easing: EASE, useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [progress, reduceMotion, delay]);

  return (
    <Animated.View
      style={[
        style,
        {
          opacity: progress,
          transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [rise, 0] }) }],
        },
      ]}
      testID={testID}
    >
      {children}
    </Animated.View>
  );
};

type ChevronProps = { open: boolean; size?: number; color: string };

/** A down chevron that turns to point up while `open`. */
export const RotatingChevron = ({ open, size = 10, color }: ChevronProps) => {
  const reduceMotion = useReduceMotion();
  const turn = useRef(new Animated.Value(open ? 1 : 0)).current;

  useEffect(() => {
    if (reduceMotion) {
      turn.setValue(open ? 1 : 0);
      return;
    }
    Animated.timing(turn, { toValue: open ? 1 : 0, duration: MOTION_MS, easing: EASE, useNativeDriver: true }).start();
  }, [open, reduceMotion, turn]);

  return (
    <Animated.View
      style={{ transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '180deg'] }) }] }}
    >
      <FontAwesome5 name="chevron-down" size={size} color={color} />
    </Animated.View>
  );
};
