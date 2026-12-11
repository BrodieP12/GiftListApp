import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { AccessibilityInfo, AppState, Switch, Text } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ThemeProvider, useAppTheme, lightColors, darkColors } from './ThemeContext';
import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE,
  loadAppearance,
  normalizeAppearance,
} from './appearanceSettings';
import { SeasonalEffect } from './decor/SeasonalEffect';
import { AppearanceSettingsScreen } from '../screens/AppearanceSettingsScreen';

let mockScheme: 'light' | 'dark' = 'light';
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({
  __esModule: true,
  default: () => mockScheme,
}));

const flush = () => act(async () => {});

/** Renders a provider and exposes the latest context value. */
const renderTheme = async (children?: React.ReactNode) => {
  const ref: { current: ReturnType<typeof useAppTheme> | null } = { current: null };
  const Probe = () => {
    ref.current = useAppTheme();
    return null;
  };
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <ThemeProvider>
        <Probe />
        {children}
      </ThemeProvider>,
    );
  });
  await flush();
  return { tree, theme: () => ref.current! };
};

const originalSeason = process.env.EXPO_PUBLIC_THEME_SEASON;

beforeEach(async () => {
  mockScheme = 'light';
  process.env.EXPO_PUBLIC_THEME_SEASON = 'holiday';
  await AsyncStorage.clear();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  // SeasonalEffect only animates while the app is in the foreground.
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true, writable: true });
});

afterEach(() => {
  jest.restoreAllMocks();
  if (originalSeason === undefined) delete process.env.EXPO_PUBLIC_THEME_SEASON;
  else process.env.EXPO_PUBLIC_THEME_SEASON = originalSeason;
});

describe('normalizeAppearance', () => {
  it('fills in defaults for missing or bad values', () => {
    expect(normalizeAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(normalizeAppearance({ colorMode: 'purple', seasonalThemes: 'yes' })).toEqual(DEFAULT_APPEARANCE);
    expect(normalizeAppearance({ colorMode: 'dark', themedAnimations: false })).toEqual({
      colorMode: 'dark',
      seasonalThemes: true,
      themedAnimations: false,
    });
  });

  it('falls back to defaults when the stored value is not JSON', async () => {
    await AsyncStorage.setItem(APPEARANCE_STORAGE_KEY, '{oops');
    await expect(loadAppearance()).resolves.toEqual(DEFAULT_APPEARANCE);
  });
});

describe('ThemeProvider appearance settings', () => {
  it('follows the phone in system mode', async () => {
    mockScheme = 'dark';
    const { tree, theme } = await renderTheme();
    expect(theme().appearance.colorMode).toBe('system');
    expect(theme().isDark).toBe(true);
    act(() => tree.unmount());
  });

  it('light or dark overrides the phone, and is saved', async () => {
    mockScheme = 'dark';
    const { tree, theme } = await renderTheme();
    await act(async () => theme().setColorMode('light'));
    expect(theme().isDark).toBe(false);
    expect(JSON.parse((await AsyncStorage.getItem(APPEARANCE_STORAGE_KEY))!)).toMatchObject({
      colorMode: 'light',
    });
    act(() => tree.unmount());
  });

  it('restores saved settings on start', async () => {
    await AsyncStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify({ colorMode: 'dark', seasonalThemes: false, themedAnimations: false }),
    );
    const { tree, theme } = await renderTheme();
    expect(theme().isDark).toBe(true);
    expect(theme().season).toBeNull();
    expect(theme().appearance.themedAnimations).toBe(false);
    act(() => tree.unmount());
  });

  it('turning seasonal themes off drops the season but keeps the color mode', async () => {
    const { tree, theme } = await renderTheme();
    await act(async () => theme().setColorMode('dark'));
    expect(theme().season?.id).toBe('holiday');
    expect(theme().colors).not.toEqual(darkColors);

    await act(async () => theme().setSeasonalThemes(false));
    expect(theme().isDark).toBe(true);
    expect(theme().season).toBeNull();
    expect(theme().currentSeason?.id).toBe('holiday');
    expect(theme().colors).toEqual(darkColors);
    expect(theme().decor).toEqual({});
    act(() => tree.unmount());
  });

  it('changing the color mode keeps seasonal themes as they were', async () => {
    const { tree, theme } = await renderTheme();
    await act(async () => theme().setSeasonalThemes(false));
    await act(async () => theme().setColorMode('light'));
    expect(theme().season).toBeNull();
    expect(theme().colors).toEqual(lightColors);

    await act(async () => theme().setSeasonalThemes(true));
    expect(theme().isDark).toBe(false);
    expect(theme().season?.id).toBe('holiday');
    act(() => tree.unmount());
  });
});

describe('SeasonalEffect and the animations setting', () => {
  it('shows falling shapes when on and nothing when off', async () => {
    const { tree, theme } = await renderTheme(<SeasonalEffect />);
    expect(tree.toJSON()).not.toBeNull();
    await act(async () => theme().setThemedAnimations(false));
    expect(tree.toJSON()).toBeNull();
    act(() => tree.unmount());
  });

  it('shows nothing when seasonal themes are off, even with animations on', async () => {
    const { tree, theme } = await renderTheme(<SeasonalEffect />);
    await act(async () => theme().setSeasonalThemes(false));
    expect(tree.toJSON()).toBeNull();
    act(() => tree.unmount());
  });
});

describe('AppearanceSettingsScreen', () => {
  const texts = (tree: renderer.ReactTestRenderer) =>
    tree.root.findAllByType(Text).map(t => [t.props.children].flat().join(''));
  const animationsSwitch = (tree: renderer.ReactTestRenderer) =>
    tree.root.findAll(n => n.type === Switch && n.props.testID === 'themed-animations-switch')[0];

  it('greys out themed animations when the phone has reduced motion on', async () => {
    (AccessibilityInfo.isReduceMotionEnabled as jest.Mock).mockResolvedValue(true);
    const { tree } = await renderTheme(<AppearanceSettingsScreen />);
    const sw = animationsSwitch(tree);
    expect(sw.props.disabled).toBe(true);
    expect(sw.props.value).toBe(false);
    expect(texts(tree)).toContain("Reduced motion is on in your phone's settings.");
    act(() => tree.unmount());
  });

  it('shows the animations sub-setting only while seasonal themes are on', async () => {
    const { tree, theme } = await renderTheme(<AppearanceSettingsScreen />);
    expect(animationsSwitch(tree)).toBeDefined();
    await act(async () => theme().setSeasonalThemes(false));
    expect(animationsSwitch(tree)).toBeUndefined();
    await act(async () => theme().setSeasonalThemes(true));
    expect(animationsSwitch(tree)).toBeDefined();
    act(() => tree.unmount());
  });

  it('lets the user switch modes and toggles', async () => {
    const { tree, theme } = await renderTheme(<AppearanceSettingsScreen />);
    expect(animationsSwitch(tree).props.disabled).toBe(false);

    const dark = tree.root.findAll(n => n.props.testID === 'color-mode-dark' && n.props.onPress)[0];
    await act(async () => dark.props.onPress());
    expect(theme().appearance.colorMode).toBe('dark');

    await act(async () => animationsSwitch(tree).props.onValueChange(false));
    expect(theme().appearance.themedAnimations).toBe(false);
    act(() => tree.unmount());
  });
});
