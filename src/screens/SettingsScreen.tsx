import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { FontAwesome5 } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { FeatureFlags, useFlag } from '../hooks/useFlag';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';

/**
 * SettingsScreen (Profile → Settings, or the gear in the Profile header)
 * ---------------------------------------------------------------------------
 * A grid of tiles, one per settings page. To add a page, register its route in
 * ProfileStack (AppNavigator.tsx) and add a tile to `SETTINGS_TILES`.
 */

/** One tile on the Settings grid. */
export interface SettingsTile {
  route: string;
  title: string;
  description: string;
  icon: string;
  /** Hidden unless this returns true; for pages behind a feature flag. */
  visible?: (flags: { notifications: boolean; emailTracking: boolean }) => boolean;
}

/** The tiles shown, in order. */
export const SETTINGS_TILES: SettingsTile[] = [
  {
    route: 'AccountSettings',
    title: 'List Preferences',
    description: 'Refine and stores for product links',
    icon: 'store',
  },
  {
    route: 'AppearanceSettings',
    title: 'Appearance',
    description: 'Themes, animations and vibration',
    icon: 'palette',
  },
  {
    route: 'FeaturesSettings',
    title: 'Features',
    description: "Turn off features you don't use",
    icon: 'puzzle-piece',
  },
  {
    route: 'NotificationSettings',
    title: 'Notifications',
    description: 'Choose what and who notifies you',
    icon: 'bell',
    visible: flags => flags.notifications,
  },
  {
    route: 'Deliveries',
    title: 'Deliveries',
    description: 'Track gifts from your order emails',
    icon: 'shipping-fast',
    visible: flags => flags.emailTracking,
  },
  {
    route: 'PrivacySettings',
    title: 'Privacy',
    description: 'Choose whether to share usage data',
    icon: 'user-shield',
  },
  {
    route: 'ArchivedLists',
    title: 'Archived Lists',
    description: 'Restore or delete archived lists',
    icon: 'archive',
  },
  {
    route: 'Account',
    title: 'Account',
    description: 'Your sign-in and account deletion',
    icon: 'user-cog',
  },
];

/** The Settings grid; tiles behind a feature flag show only when it is on. */
export const SettingsScreen = () => {
  const navigation = useNavigation<any>();
  const notifications = useFlag(FeatureFlags.notifications);
  const emailTracking = useFlag(FeatureFlags.emailTracking);
  const { colors } = useAppTheme();
  const styles = createStyles(colors);

  const tiles = SETTINGS_TILES.filter(t => !t.visible || t.visible({ notifications, emailTracking }));

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.grid}>
        {tiles.map(tile => (
          <TouchableOpacity
            key={tile.route}
            style={styles.tile}
            onPress={() => navigation.navigate(tile.route)}
            accessibilityRole="button"
            accessibilityLabel={tile.title}
            accessibilityHint={tile.description}
            testID={`settings-tile-${tile.route}`}
          >
            <View style={styles.iconCircle}>
              <FontAwesome5 name={tile.icon} size={20} color={colors.primary} solid />
            </View>
            <Text style={styles.tileTitle}>{tile.title}</Text>
            <Text style={styles.tileDescription}>{tile.description}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </ScrollView>
  );
};

/** Styles for `SettingsScreen`, built from the active theme. */
const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 16, paddingBottom: 80 },
    grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
    tile: {
      width: '48%',
      minHeight: 140,
      backgroundColor: colors.card,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 16,
      padding: 16,
      marginBottom: 14,
    },
    iconCircle: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: colors.primary + '20',
      justifyContent: 'center',
      alignItems: 'center',
      marginBottom: 12,
    },
    tileTitle: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 4 },
    tileDescription: { fontSize: 12, color: colors.textDim, lineHeight: 16 },
  });
