/**
 * Motion.tsx
 *
 * Small, quiet animations used across the app so things don't just pop in:
 *
 * - Reveal: fades a block in (with a few pixels of drop) and slides it shut,
 *   pulling what's below it up smoothly. For panels, banners and fields that
 *   show and hide.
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
/** If an animation hasn't reported finishing by now, snap it to its end. */
const SAFETY_MS = MOTION_MS * 2;

type RevealProps = {
  /** Whether the content is shown. Keep passing children while it closes. */
  visible: boolean;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/**
 * - opening: at its natural height, fading and dropping in.
 * - open: no animated styles at all.
 * - closing: its height, opacity and drop sliding shut.
 */
type RevealPhase = 'opening' | 'open' | 'closing';

/**
 * Shows its children when `visible` turns on and slides them shut when it
 * turns off. Content shown from the start appears without animating.
 *
 * Opening never waits on a measurement or on an animation finishing: the
 * content takes its natural height straight away and only fades and drops
 * in. (Sliding the height open meant starting at zero height and waiting for
 * the content to report its size; on Android the list's Filter panel could
 * stay open at zero height, so nothing showed.) Closing slides the height,
 * since it is known by then. If an animation never reports finishing, a
 * timer puts the block in its end state.
 */
export const Reveal = ({ visible, children, style, testID }: RevealProps) => {
  const reduceMotion = useReduceMotion();
  const progress = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const [mounted, setMounted] = useState(visible);
  const [phase, setPhase] = useState<RevealPhase>('open');
  const [height, setHeight] = useState(0);
  const heightRef = useRef(0);
  const first = useRef(true);
  const safety = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearSafety = () => {
    if (safety.current) clearTimeout(safety.current);
    safety.current = null;
  };
  /** Runs `end` once the animation finishes, or after SAFETY_MS if it never says so. */
  const animateTo = (toValue: 0 | 1, end: () => void) => {
    clearSafety();
    const finish = () => {
      clearSafety();
      progress.stopAnimation();
      progress.setValue(toValue);
      end();
    };
    safety.current = setTimeout(finish, SAFETY_MS);
    Animated.timing(progress, { toValue, duration: MOTION_MS, easing: EASE, useNativeDriver: false }).start(
      ({ finished }) => finished && finish()
    );
  };
  useEffect(() => clearSafety, []);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    clearSafety();
    progress.stopAnimation();
    if (visible) {
      setMounted(true);
      if (reduceMotion) {
        progress.setValue(1);
        setPhase('open');
        return;
      }
      setPhase('opening');
      animateTo(1, () => setPhase('open'));
    } else {
      // Never laid out, or animations off: nothing to slide shut.
      if (reduceMotion || heightRef.current === 0) {
        progress.setValue(0);
        setPhase('open');
        setMounted(false);
        return;
      }
      setPhase('closing');
      animateTo(0, () => {
        setMounted(false);
        setPhase('open');
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const onLayout = (e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    if (h <= 0) return;
    heightRef.current = h;
    setHeight(h);
  };

  if (!mounted) return null;

  const drop = { transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [-DROP, 0] }) }] };
  const animated =
    phase === 'open'
      ? null
      : phase === 'opening'
        ? { opacity: progress, ...drop }
        : {
            overflow: 'hidden' as const,
            height: progress.interpolate({ inputRange: [0, 1], outputRange: [0, height] }),
            opacity: progress,
            ...drop,
          };

  return (
    <Animated.View style={animated} testID={testID}>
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
