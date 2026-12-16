/**
 * ProgressRing.tsx
 *
 * A small circular progress indicator. Given a `progress` (0 to 1) the ring
 * fills clockwise from the top; without one it shows a short arc that spins,
 * for work whose progress isn't known yet.
 */
import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** How much of the ring the spinning arc covers when progress is unknown. */
const INDETERMINATE_ARC = 0.25;

interface ProgressRingProps {
  /** 0 to 1. Leave undefined while progress is unknown: the ring spins. */
  progress?: number;
  size?: number;
  strokeWidth?: number;
  color: string;
  /** The unfilled part of the ring. */
  trackColor: string;
  testID?: string;
}

/** Clamps progress to 0..1; anything else (NaN, undefined) is "unknown". */
export const normalizeProgress = (progress?: number): number | undefined =>
  typeof progress === 'number' && Number.isFinite(progress)
    ? Math.min(1, Math.max(0, progress))
    : undefined;

export const ProgressRing = ({
  progress,
  size = 14,
  strokeWidth = 2,
  color,
  trackColor,
  testID,
}: ProgressRingProps) => {
  const value = normalizeProgress(progress);
  const determinate = value !== undefined;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  // Fill: eases toward each new progress value instead of jumping.
  const fill = useRef(new Animated.Value(value ?? 0)).current;
  useEffect(() => {
    if (!determinate) return;
    const anim = Animated.timing(fill, {
      toValue: value,
      duration: 250,
      easing: Easing.out(Easing.quad),
      useNativeDriver: false, // SVG props can't use the native driver
    });
    anim.start();
    return () => anim.stop();
  }, [determinate, value, fill]);

  // Spin: only while progress is unknown.
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (determinate) return;
    spin.setValue(0);
    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 900,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [determinate, spin]);

  const dashOffset = determinate
    ? fill.interpolate({ inputRange: [0, 1], outputRange: [circumference, 0] })
    : circumference * (1 - INDETERMINATE_ARC);
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

  return (
    <View
      testID={testID}
      style={{ width: size, height: size }}
      accessibilityRole="progressbar"
      accessibilityValue={
        determinate ? { min: 0, max: 100, now: Math.round((value as number) * 100) } : undefined
      }
    >
      <Animated.View
        style={[StyleSheet.absoluteFill, !determinate && { transform: [{ rotate }] }]}
      >
        {/* Rotated -90deg so the fill starts at 12 o'clock. */}
        <Svg width={size} height={size} style={{ transform: [{ rotate: '-90deg' }] }}>
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            stroke={trackColor}
            strokeWidth={strokeWidth}
            fill="none"
          />
          <AnimatedCircle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={`${circumference} ${circumference}`}
            strokeDashoffset={dashOffset}
            fill="none"
          />
        </Svg>
      </Animated.View>
    </View>
  );
};
