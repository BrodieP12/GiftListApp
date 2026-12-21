import React from 'react';
import { View, Text, StyleSheet, Switch } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { FontAwesome5 } from '@expo/vector-icons';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import { FeatureFlags, useRemoteFlag } from '../hooks/useFlag';
import type { FeatureFlag } from '../hooks/useFlag';
import { FEATURE_PACKS, FeaturePackService, useFeaturePacksOff } from '../services/FeaturePacks';
import type { FeaturePack } from '../services/FeaturePacks';
import { posthog } from '../config/posthog';

/**
 * FeaturesSettingsScreen (Profile → Settings → Features)
 * ---------------------------------------------------------------------------
 * One card per optional feature pack (`FEATURE_PACKS`), each with a switch.
 * A pack is listed only while PostHog has at least one of its flags on, so
 * features still being rolled out don't appear here. Turning a pack off hides
 * it straight away and deletes nothing; see `FeaturePacks`.
 */

/** Whether PostHog has each flag on, keyed by flag (one hook call per flag, in a fixed order). */
const useRemoteFlags = (): Record<string, boolean> => {
  const result: Record<string, boolean> = {};
  for (const flag of Object.values(FeatureFlags) as FeatureFlag[]) {
    // A hook in a loop is safe here: FeatureFlags is a constant, so the calls never change order.
    result[flag] = useRemoteFlag(flag);
  }
  return result;
};

/** The Features settings page: switches for optional features. */
export const FeaturesSettingsScreen = () => {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const off = useFeaturePacksOff();
  const remote = useRemoteFlags();

  const packs = FEATURE_PACKS.filter(pack => pack.flags.some(flag => remote[flag]));

  const toggle = (pack: FeaturePack, on: boolean) => {
    posthog?.capture('feature_pack_toggled', { pack: pack.id, on });
    FeaturePackService.setPackOn(pack.id, on);
  };

  /** Track and thumb colors for a switch in the given state. */
  const switchColors = (on: boolean) => ({
    trackColor: { false: colors.border, true: colors.primary + '80' },
    thumbColor: on ? colors.primary : colors.textDim,
  });

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.intro}>
        Turn off anything you don't use to keep the app simple. Nothing is deleted: turn a feature back on and
        it's all still there. These choices are saved on this device.
      </Text>

      {packs.length === 0 && (
        <Text style={styles.empty} testID="features-empty">
          There are no optional features to choose from yet.
        </Text>
      )}

      {packs.map(pack => {
        const on = !off.has(pack.id);
        return (
          <View key={pack.id} style={[styles.card, !on && styles.cardOff]} testID={`feature-pack-${pack.id}`}>
            <View style={styles.row}>
              <View style={styles.iconCircle}>
                <FontAwesome5 name={pack.icon} size={16} color={on ? colors.primary : colors.textDim} solid />
              </View>
              <View style={styles.rowText}>
                <Text style={styles.title}>{pack.title}</Text>
                <Text style={styles.subtitle}>{pack.description}</Text>
              </View>
              <Switch
                value={on}
                onValueChange={value => toggle(pack, value)}
                accessibilityLabel={pack.title}
                accessibilityHint={pack.description}
                testID={`feature-pack-switch-${pack.id}`}
                {...switchColors(on)}
              />
            </View>
            <View style={styles.includes}>
              {pack.includes.map(line => (
                <Text key={line} style={styles.includeLine}>
                  {'•  '}
                  {line}
                </Text>
              ))}
            </View>
          </View>
        );
      })}
    </ScrollView>
  );
};

/** Styles for this screen, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 16, paddingBottom: 80 },
    intro: { fontSize: 13, color: colors.textDim, lineHeight: 18, marginBottom: 16 },
    empty: { fontSize: 14, color: colors.textDim, textAlign: 'center', marginTop: 24 },
    card: {
      backgroundColor: colors.card,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 12,
      padding: 16,
      marginBottom: 12,
    },
    cardOff: { opacity: 0.7 },
    row: { flexDirection: 'row', alignItems: 'center' },
    iconCircle: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.primary + '20',
      justifyContent: 'center',
      alignItems: 'center',
      marginRight: 12,
    },
    rowText: { flex: 1, marginRight: 12 },
    title: { fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: 2 },
    subtitle: { fontSize: 13, color: colors.textDim, lineHeight: 18 },
    includes: {
      marginTop: 12,
      paddingTop: 10,
      paddingLeft: 48,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    includeLine: { fontSize: 12, color: colors.textDim, lineHeight: 18 },
  });
