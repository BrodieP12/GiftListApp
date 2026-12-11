import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { gradientVector } from './gradientVector';
import { fallKeyframes, makeParticles, SeasonalEffect, SWAY_STEPS } from './SeasonalEffect';
import { ThemePattern } from './ThemePattern';
import { ThemeGradient } from './ThemeGradient';
import { ThemeProvider } from '../ThemeContext';

describe('gradientVector', () => {
  it('90deg runs left to right', () => {
    expect(gradientVector(90)).toEqual({ x1: 0, y1: 0.5, x2: 1, y2: 0.5 });
  });
  it('180deg runs top to bottom', () => {
    expect(gradientVector(180)).toEqual({ x1: 0.5, y1: 0, x2: 0.5, y2: 1 });
  });
  it('0deg runs bottom to top', () => {
    expect(gradientVector(0)).toEqual({ x1: 0.5, y1: 1, x2: 0.5, y2: 0 });
  });
});

describe('sway', () => {
  // Animated.loop snaps the value back to the start of each pass, so the
  // swing must start and end in the centre or every shape jumps sideways.
  it('starts and ends each swing in the centre', () => {
    const offsets = SWAY_STEPS.map(t => Math.sin(t * 2 * Math.PI));
    expect(SWAY_STEPS[0]).toBe(0);
    expect(SWAY_STEPS[SWAY_STEPS.length - 1]).toBe(1);
    expect(offsets[0]).toBeCloseTo(0);
    expect(offsets[offsets.length - 1]).toBeCloseTo(0);
    expect(Math.max(...offsets)).toBeCloseTo(1);
    expect(Math.min(...offsets)).toBeCloseTo(-1);
  });
});

describe('fallKeyframes', () => {
  const lerp = ({ inputRange, outputRange }: { inputRange: number[]; outputRange: number[] }, t: number) => {
    for (let i = 1; i < inputRange.length; i++) {
      if (t <= inputRange[i]) {
        const [a, b] = [inputRange[i - 1], inputRange[i]];
        return outputRange[i - 1] + ((outputRange[i] - outputRange[i - 1]) * (t - a)) / (b - a);
      }
    }
    return outputRange[outputRange.length - 1];
  };

  it.each([0, 0.0001, 0.3, 0.75, 0.9999, 1])('loops without a jump on screen (startAt %p)', startAt => {
    const k = fallKeyframes(startAt, -20, 820);
    // Non-decreasing input, as Animated requires.
    k.inputRange.forEach((v, i) => i && expect(v).toBeGreaterThanOrEqual(k.inputRange[i - 1]));
    expect(k.inputRange[0]).toBe(0);
    expect(k.inputRange[k.inputRange.length - 1]).toBe(1);
    // Over a loop and into the next, the shape only ever moves down, except
    // for jumping from below the screen (y > 800) back to above it (y < 0).
    const ts = [...Array.from({ length: 1001 }, (_, i) => i / 1000), 0];
    let last = lerp(k, ts[0]);
    for (const t of ts.slice(1)) {
      const y = lerp(k, t);
      if (y < last - 1e-9) {
        expect(last).toBeGreaterThan(800);
        expect(y).toBeLessThan(0);
      }
      last = y;
    }
  });

  it('starts part-way down', () => {
    expect(lerp(fallKeyframes(0.5, 0, 100), 0)).toBeCloseTo(50);
  });
});

describe('makeParticles', () => {
  it('caps the count at 40 and never goes negative', () => {
    expect(makeParticles(500, 1, 'snow')).toHaveLength(40);
    expect(makeParticles(-3, 1, 'snow')).toHaveLength(0);
  });

  it('falls faster at higher speed', () => {
    const r = () => 0.5;
    const slow = makeParticles(1, 1, 'snow', r)[0];
    const fast = makeParticles(1, 2, 'snow', r)[0];
    expect(fast.fallMs).toBeCloseTo(slow.fallMs / 2);
  });

  it('only leaves tumble', () => {
    const r = () => 0.5;
    expect(makeParticles(1, 1, 'leaves', r)[0].spin).toBeGreaterThanOrEqual(1);
    expect(Math.abs(makeParticles(1, 1, 'snow', r)[0].spin)).toBeLessThan(0.2);
  });
});

describe('decor components', () => {
  const original = process.env.EXPO_PUBLIC_THEME_SEASON;
  afterEach(() => {
    if (original === undefined) delete process.env.EXPO_PUBLIC_THEME_SEASON;
    else process.env.EXPO_PUBLIC_THEME_SEASON = original;
  });

  const renderWith = (season: string) => {
    process.env.EXPO_PUBLIC_THEME_SEASON = season;
    // ThemeProvider reads the forced season when it mounts.
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <ThemeProvider>
          <ThemeGradient />
          <ThemePattern />
          <SeasonalEffect />
        </ThemeProvider>,
      );
    });
    return tree;
  };

  it('renders the Christmas decorations without crashing', () => {
    const tree = renderWith('holiday');
    expect(tree.toJSON()).not.toBeNull();
    act(() => tree.unmount());
  });

  it('renders nothing for the regular theme', () => {
    const tree = renderWith('none');
    expect(tree.toJSON()).toBeNull();
    act(() => tree.unmount());
  });
});
