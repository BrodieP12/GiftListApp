/**
 * SeasonalEffect.tsx
 *
 * Shapes drifting down over the whole app (snow, hearts, leaves), from the
 * current theme's `decor.effect`. Mounted once at the app root above the
 * navigator. It never blocks touches (`pointerEvents="none"`).
 *
 * Uses React Native's built-in Animated API with the native driver, so the
 * motion runs off the JS thread and needs no extra native module (it ships
 * over the air). It renders nothing when:
 * - the theme has no effect (seasonal themes off, or no season today),
 * - the user turned off themed animations (Profile → Settings → Appearance),
 * - the phone's Reduce Motion accessibility setting is on,
 * - the app is in the background (stops the animations to save battery).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Easing,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { EffectKind } from '../palettes';
import { useAppTheme } from '../ThemeContext';
import { useReduceMotion } from '../useReduceMotion';

const MAX_COUNT = 40;
/** Seconds for a shape to fall the full screen height at speed 1. */
const BASE_FALL_SECONDS = 12;

const ICONS: Record<EffectKind, string> = {
  snow: 'snowflake',
  hearts: 'heart',
  leaves: 'leaf',
};

/** Points along one swing; sin() of them gives a smooth sway that starts and
 * ends at the centre, so looping it is seamless. Exported for tests. */
export const SWAY_STEPS = Array.from({ length: 17 }, (_, i) => i / 16);

interface ParticleSpec {
  /** 0-1 across the screen width. */
  x: number;
  size: number;
  /** How far it drifts left/right, in px. */
  sway: number;
  /** Duration of one full fall, ms. */
  fallMs: number;
  /** Where in its fall it starts (0-1), so they don't all begin at the top. */
  startAt: number;
  swayMs: number;
  /** Full turns per fall; leaves tumble, snow and hearts barely turn. */
  spin: number;
  opacity: number;
}

/** Random-but-stable particle layout; exported for tests. */
export const makeParticles = (
  count: number,
  speed: number,
  kind: EffectKind,
  random: () => number = Math.random,
): ParticleSpec[] => {
  const n = Math.max(0, Math.min(MAX_COUNT, Math.round(count)));
  const s = speed > 0 ? speed : 1;
  return Array.from({ length: n }, () => {
    const depth = random(); // 0 = far (small, slow, faint), 1 = near
    return {
      x: random(),
      size: 8 + depth * 10,
      sway: 10 + random() * 25,
      fallMs: ((BASE_FALL_SECONDS * 1000) / s) * (1.4 - depth * 0.6),
      startAt: random(),
      swayMs: 2500 + random() * 2500,
      spin: kind === 'leaves' ? 1 + random() : (random() - 0.5) * 0.3,
      opacity: 0.45 + depth * 0.45,
    };
  });
};

const Particle = ({
  spec,
  kind,
  color,
  width,
  height,
}: {
  spec: ParticleSpec;
  kind: EffectKind;
  color: string;
  width: number;
  height: number;
}) => {
  const fall = useRef(new Animated.Value(spec.startAt)).current;
  const sway = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let stopped = false;
    // First fall starts part-way down; after that, loop from the top.
    const run = (from: number) => {
      fall.setValue(from);
      Animated.timing(fall, {
        toValue: 1,
        duration: spec.fallMs * (1 - from),
        easing: Easing.linear,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished && !stopped) run(0);
      });
    };
    run(spec.startAt);

    // One 0 -> 1 pass is a full left-right-left swing (see `translateX`).
    // Animated.loop resets the value to 0 before every pass, so the swing has
    // to begin and end at the same place, or each reset makes the shape jump
    // sideways.
    const swayLoop = Animated.loop(
      Animated.timing(sway, {
        toValue: 1,
        duration: spec.swayMs * 2,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    swayLoop.start();

    return () => {
      stopped = true;
      fall.stopAnimation();
      swayLoop.stop();
    };
  }, [fall, sway, spec]);

  const translateY = fall.interpolate({
    inputRange: [0, 1],
    outputRange: [-spec.size * 2, height + spec.size * 2],
  });
  const translateX = sway.interpolate({
    inputRange: SWAY_STEPS,
    outputRange: SWAY_STEPS.map(t => Math.sin(t * 2 * Math.PI) * spec.sway),
  });
  const rotate = fall.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${spec.spin * 360}deg`] });

  return (
    <Animated.View
      style={[
        styles.particle,
        {
          left: spec.x * width,
          opacity: spec.opacity,
          transform: [{ translateY }, { translateX }, { rotate }],
        },
      ]}
    >
      <FontAwesome5 name={ICONS[kind]} size={spec.size} color={color} solid />
    </Animated.View>
  );
};

/** True while the app is in the foreground. */
const useAppActive = () => {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => setActive(s === 'active'));
    return () => sub.remove();
  }, []);
  return active;
};

export const SeasonalEffect = () => {
  const { decor, appearance } = useAppTheme();
  const effect = appearance.themedAnimations ? decor.effect : undefined;
  const reduceMotion = useReduceMotion();
  const active = useAppActive();
  const { width, height } = useWindowDimensions();

  const particles = useMemo(
    () => (effect ? makeParticles(effect.count, effect.speed, effect.kind) : []),
    [effect],
  );

  if (!effect || reduceMotion || !active || particles.length === 0) return null;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {particles.map((spec, i) => (
        <Particle key={i} spec={spec} kind={effect.kind} color={effect.color} width={width} height={height} />
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  particle: {
    position: 'absolute',
    top: 0,
  },
});
