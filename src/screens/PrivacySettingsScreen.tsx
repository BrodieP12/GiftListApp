import React, { useState } from 'react';
import { View, Text, StyleSheet, Switch, Alert } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { useAuth } from '../hooks/useAuth';
import { UserService } from '../services/UserService';
import { CrashLogger } from '../services/LoggingService';
import { mayTrack } from '../services/AnalyticsConsent';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';

/**
 * PrivacySettingsScreen (Profile → Settings → Privacy)
 * ---------------------------------------------------------------------------
 * "Share usage data": whether the app records what you do in it (screens
 * opened, buttons tapped, features used) to help improve GiftList. Saved on
 * the account (profiles.analytics_opt_out), so it follows you to other
 * phones. Accounts of children under 13 are never tracked: the switch shows
 * off and can't be turned on. AnalyticsConsent applies the choice.
 */
export const PrivacySettingsScreen = () => {
  const { user, updateAnalyticsOptOut } = useAuth();
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const [saving, setSaving] = useState(false);

  const isMinor = user?.minorProtection?.isMinor ?? false;
  const sharing = mayTrack(user);

  /** Saves the switch straight away; tracking follows once it's saved. */
  const toggleSharing = async (on: boolean) => {
    if (!user || isMinor) return;
    setSaving(true);
    try {
      await UserService.updateAnalyticsOptOut(user.uid, !on);
      updateAnalyticsOptOut(!on);
    } catch (error) {
      CrashLogger.error(error, 'PrivacySettingsScreen.toggleSharing');
      Alert.alert('Save Issue', 'Could not save this setting. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const hint = isMinor
    ? "Usage data is never collected for accounts of children under 13."
    : sharing
      ? 'GiftList records which screens and features you use, linked to your account but not your name or email, to see what to improve.'
      : 'Off: GiftList records nothing about how you use the app.';

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={[styles.card, isMinor && styles.disabled]}>
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.title}>Share usage data</Text>
            <Text style={styles.subtitle}>{hint}</Text>
          </View>
          <Switch
            value={sharing}
            disabled={isMinor || saving || !user}
            onValueChange={toggleSharing}
            accessibilityLabel="Share usage data"
            accessibilityHint={isMinor ? 'Not available for accounts of children under 13.' : undefined}
            testID="share-usage-data-switch"
            trackColor={{ false: colors.border, true: colors.primary + '80' }}
            thumbColor={sharing ? colors.primary : colors.textDim}
          />
        </View>
      </View>
    </ScrollView>
  );
};

/** Styles for `PrivacySettingsScreen`, built from the active theme (matches Appearance). */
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
    title: { fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: 4 },
    subtitle: { fontSize: 13, color: colors.textDim, lineHeight: 18 },
  });
