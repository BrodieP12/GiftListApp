import React from 'react';
import { View, Text, StyleSheet, Switch, TouchableOpacity, useColorScheme } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { FontAwesome5 } from '@expo/vector-icons';
import { useAppTheme, ThemeColors, ColorMode } from '../theme/ThemeContext';
import { useReduceMotion } from '../theme/useReduceMotion';
import { posthog } from '../config/posthog';
import { useHapticsSetting } from '../services/HapticsService';

/**
 * AppearanceSettingsScreen (Profile → Settings → Appearance)
 * ---------------------------------------------------------------------------
 * Four settings, each applied and saved on this phone as soon as it changes:
 * - Light / dark mode: System (follow the phone), Light or Dark.
 * - Seasonal themes: on/off. Independent of light/dark.
 *   - Animations: a sub-setting shown under it only while seasonal themes are
 *     on, for the falling shapes. Greyed out, and shown as off, while the
 *     phone's Reduce Motion setting is on.
 * - Vibration: on/off, for the buzz when you claim or unclaim an item.
 */

const COLOR_MODE_OPTIONS: { mode: ColorMode; label: string; icon: string }[] = [
  { mode: 'system', label: 'System', icon: 'mobile-alt' },
  { mode: 'light', label: 'Light', icon: 'sun' },
  { mode: 'dark', label: 'Dark', icon: 'moon' },
];

/** Settings for light/dark mode, seasonal themes and their animations. */
export const AppearanceSettingsScreen = () => {
  const { colors, appearance, currentSeason, setColorMode, setSeasonalThemes, setThemedAnimations } =
    useAppTheme();
  const systemScheme = useColorScheme();
  const reduceMotion = useReduceMotion();
  const [hapticsOn, setHapticsOn] = useHapticsSetting();
  const styles = createStyles(colors);

  const colorModeHint =
    appearance.colorMode === 'system'
      ? `Matches your phone's setting (${systemScheme === 'dark' ? 'dark' : 'light'} right now).`
      : `Always ${appearance.colorMode}, whatever your phone is set to.`;

  const seasonalHint = currentSeason
    ? appearance.seasonalThemes
      ? `Showing the ${currentSeason.name} theme now.`
      : `The ${currentSeason.name} theme is available now.`
    : "Holiday colors and decorations for Valentine's Day, Halloween and Christmas.";

  const animationsHint = reduceMotion
    ? "Reduced motion is on in your phone's settings."
    : 'Falling snow, hearts or leaves.';

  /** Track and thumb colors for a switch in the given state. */
  const switchColors = (on: boolean) => ({
    trackColor: { false: colors.border, true: colors.primary + '80' },
    thumbColor: on ? colors.primary : colors.textDim,
  });

  const animationsOn = appearance.themedAnimations && !reduceMotion;

  const chooseColorMode = (mode: ColorMode) => {
    if (mode !== appearance.colorMode) posthog?.capture('appearance_changed', { setting: 'color_mode', value: mode });
    setColorMode(mode);
  };
  const toggleSeasonalThemes = (on: boolean) => {
    posthog?.capture('appearance_changed', { setting: 'seasonal_themes', value: on });
    setSeasonalThemes(on);
  };
  const toggleThemedAnimations = (on: boolean) => {
    posthog?.capture('appearance_changed', { setting: 'themed_animations', value: on });
    setThemedAnimations(on);
  };
  const toggleHaptics = (on: boolean) => {
    posthog?.capture('appearance_changed', { setting: 'haptics', value: on });
    setHapticsOn(on);
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.title}>Light or dark mode</Text>
        <Text style={styles.subtitle}>{colorModeHint}</Text>
        <View style={styles.segment} accessibilityRole="radiogroup">
          {COLOR_MODE_OPTIONS.map(({ mode, label, icon }) => {
            const selected = appearance.colorMode === mode;
            return (
              <TouchableOpacity
                key={mode}
                style={[styles.segmentOption, selected && styles.segmentOptionSelected]}
                onPress={() => chooseColorMode(mode)}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                accessibilityLabel={`${label} mode`}
                testID={`color-mode-${mode}`}
              >
                <FontAwesome5 name={icon} size={14} color={selected ? colors.onPrimary : colors.textDim} solid />
                <Text style={[styles.segmentLabel, selected && styles.segmentLabelSelected]}>{label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <View style={styles.card}>
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.title}>Seasonal themes</Text>
            <Text style={styles.subtitle}>{seasonalHint}</Text>
          </View>
          <Switch
            value={appearance.seasonalThemes}
            onValueChange={toggleSeasonalThemes}
            accessibilityLabel="Seasonal themes"
            testID="seasonal-themes-switch"
            {...switchColors(appearance.seasonalThemes)}
          />
        </View>

        {appearance.seasonalThemes && (
          <View style={[styles.subRow, reduceMotion && styles.disabled]}>
            <View style={styles.rowText}>
              <Text style={styles.subTitle}>Animations</Text>
              <Text style={styles.subtitle}>{animationsHint}</Text>
            </View>
            <Switch
              value={animationsOn}
              disabled={reduceMotion}
              onValueChange={toggleThemedAnimations}
              accessibilityLabel="Seasonal animations"
              accessibilityHint={reduceMotion ? "Reduced motion is on in your phone's settings." : undefined}
              testID="themed-animations-switch"
              {...switchColors(animationsOn)}
            />
          </View>
        )}
      </View>

      <View style={styles.card}>
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.title}>Vibration</Text>
            <Text style={styles.subtitle}>A little buzz when you claim or unclaim a gift.</Text>
          </View>
          <Switch
            value={hapticsOn}
            onValueChange={toggleHaptics}
            accessibilityLabel="Vibration"
            testID="haptics-switch"
            {...switchColors(hapticsOn)}
          />
        </View>
      </View>
    </ScrollView>
  );
};

/** Styles for this screen, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 16, paddingBottom: 80 },
    card: {
      backgroundColor: colors.card,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 12,
      padding: 16,
      marginBottom: 16,
    },
    disabled: { opacity: 0.5 },
    row: { flexDirection: 'row', alignItems: 'center' },
    rowText: { flex: 1, marginRight: 12 },
    // Sub-setting inside a card: divider above, indented under its parent.
    subRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 14,
      paddingTop: 14,
      paddingLeft: 14,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    subTitle: { fontSize: 15, fontWeight: '600', color: colors.text, marginBottom: 4 },
    title: { fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: 4 },
    subtitle: { fontSize: 13, color: colors.textDim, lineHeight: 18 },
    segment: {
      flexDirection: 'row',
      marginTop: 12,
      backgroundColor: colors.surfaceMuted,
      borderRadius: 10,
      padding: 3,
    },
    segmentOption: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 9,
      borderRadius: 8,
      gap: 6,
    },
    segmentOptionSelected: { backgroundColor: colors.primary },
    segmentLabel: { fontSize: 14, fontWeight: '600', color: colors.textDim },
    segmentLabelSelected: { color: colors.onPrimary },
  });
