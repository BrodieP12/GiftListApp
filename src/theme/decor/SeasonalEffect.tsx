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

/** The icon drawn for each falling-shape effect. */
const ICONS: Record<EffectKind, string> = {
  snow: 'snowflake',
  hearts: 'heart',
  leaves: 'leaf',
};

/** Points along one swing; sin() of them gives a smooth sway that starts and
 * ends at the centre, so looping it is seamless. Exported for tests. */
export const SWAY_STEPS = Array.from({ length: 17 }, (_, i) => i / 16);

/** The fixed, randomly chosen properties of one falling shape. */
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

/**
 * Keyframes for one looped fall. Each shape's loop value runs 0 -> 1 and then
 * snaps back to 0 (Animated.loop), but the shape should start part-way down,
 * at `startAt`. So the keyframes are shifted by `startAt`: from `startAt` to
 * the end, an instant wrap back to the start (off screen; two equal input
 * points, which Animated supports in JS and natively), then on to `startAt`
 * again. The output is the same at 0 and 1, so the snap back is invisible.
 * Exported for tests.
 */
export const fallKeyframes = (startAt: number, from: number, to: number) => {
  /** Interpolates between the start and end values. */
  const at = (t: number) => from + (to - from) * t;
  const s = Math.min(Math.max(startAt, 0), 1);
  const cut = 1 - s;
  // Starting at the top (or bottom): a plain fall, no shift needed.
  if (s <= 0 || s >= 1) return { inputRange: [0, 1], outputRange: [from, to] };
  return {
    inputRange: [0, cut, cut, 1],
    outputRange: [at(s), to, from, at(s)],
  };
};

const ParticleView = ({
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
  const fall = useRef(new Animated.Value(0)).current;
  const sway = useRef(new Animated.Value(0)).current;

  // Both motions are single timings looped on the native side, so nothing
  // hands back to JavaScript mid-animation (each hand-back re-applies the
  // JS-side starting values to the view and makes it jump).
  useEffect(() => {
    const loops = [
      Animated.loop(
        Animated.timing(fall, {
          toValue: 1,
          duration: spec.fallMs,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
      ),
      // One 0 -> 1 pass is a full left-right-left swing (see `translateX`),
      // so it starts and ends in the centre and the loop's reset is seamless.
      Animated.loop(
        Animated.timing(sway, {
          toValue: 1,
          duration: spec.swayMs * 2,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
      ),
    ];
    loops.forEach(l => l.start());
    return () => loops.forEach(l => l.stop());
  }, [fall, sway, spec]);

  // Built once per shape: a new interpolation on every render makes Animated
  // detach the old one, which resets the view to its defaults for a frame.
  const transform = useMemo(() => {
    const y = fallKeyframes(spec.startAt, -spec.size * 2, height + spec.size * 2);
    const turn = fallKeyframes(spec.startAt, 0, spec.spin * 360);
    return [
      { translateY: fall.interpolate(y) },
      {
        translateX: sway.interpolate({
          inputRange: SWAY_STEPS,
          outputRange: SWAY_STEPS.map(t => Math.sin(t * 2 * Math.PI) * spec.sway),
        }),
      },
      {
        rotate: fall.interpolate({
          inputRange: turn.inputRange,
          outputRange: turn.outputRange.map(d => `${d}deg`),
        }),
      },
    ];
  }, [fall, sway, spec, height]);

  return (
    <Animated.View style={[styles.particle, { left: spec.x * width, opacity: spec.opacity, transform }]}>
      <FontAwesome5 name={ICONS[kind]} size={spec.size} color={color} solid />
    </Animated.View>
  );
};

/** Re-renders only if its own props change, so other updates can't disturb it. */
const Particle = React.memo(ParticleView);

/** True while the app is in the foreground. */
const useAppActive = () => {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => setActive(s === 'active'));
    return () => sub.remove();
  }, []);
  return active;
};

/** Falling seasonal shapes over the whole app, when enabled and motion is allowed. */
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
    // Clipped: on the web a flake drifting past the edge would otherwise
    // widen the page, and full-screen pop-ups would then run off the side.
    <View style={[StyleSheet.absoluteFill, styles.clip]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {particles.map((spec, i) => (
        <Particle key={i} spec={spec} kind={effect.kind} color={effect.color} width={width} height={height} />
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  clip: {
    overflow: 'hidden',
  },
  particle: {
    position: 'absolute',
    top: 0,
  },
});
