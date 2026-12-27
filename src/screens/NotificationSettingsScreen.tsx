import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Switch,
  Alert,
  ActivityIndicator,
  Linking,
  Platform,
} from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { FontAwesome5 } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { NOTIFICATION_EVENT_META, mergeNotificationPreferences } from '../constants/notifications';
import { useAuth } from '../hooks/useAuth';
import { FeatureFlags, useFlag } from '../hooks/useFlag';
import { useConversations } from '../hooks/useConversations';
import { useLists } from '../hooks/useLists';
import { useNotifications } from '../hooks/useNotifications';
import { NotificationService } from '../services/NotificationService';
import { PushNotificationService } from '../services/PushNotificationService';
import { WebPushService, WebPushPermission, WebPushSupport } from '../services/WebPushService';
import { CrashLogger } from '../services/LoggingService';
import { posthog } from '../config/posthog';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import { chatDisplayName } from '../services/MessageService';
import {
  NotificationEventConfig,
  NotificationEventType,
  NotificationPreferences,
} from '../types/notifications';

/** Settings for which events notify the user, and how. */
export const NotificationSettingsScreen = () => {
  const navigation = useNavigation<any>();
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const { preferences, savePreferences } = useNotifications();
  const { user } = useAuth();
  const { conversations } = useConversations(user?.uid);
  const { ownedLists, sharedLists } = useLists(user?.uid);
  // "Price Drops" only means something once price alerts are switched on.
  const priceTrackingOn = useFlag(FeatureFlags.priceTracking);
  // Likewise gift arrivals and reservation reminders, with claim stages.
  const claimStagesOn = useFlag(FeatureFlags.claimStages);
  // And occasion reminders and date changes, with occasions.
  const occasionsOn = useFlag(FeatureFlags.occasions);
  // And thank-yous and being asked to say what you gave, with the thank-you tracker.
  const thankYousOn = useFlag(FeatureFlags.thankYous);
  // And group gift alerts, with group gifts.
  const groupGiftsOn = useFlag(FeatureFlags.groupGifts);
  // And "names drawn", with gift exchanges.
  const secretSantaOn = useFlag(FeatureFlags.secretSanta);
  // And order updates, with order tracking.
  const emailTrackingOn = useFlag(FeatureFlags.emailTracking);
  const visibleEventMeta = useMemo(
    () => NOTIFICATION_EVENT_META.filter((meta) => {
      if (meta.type === 'price_drop') return priceTrackingOn;
      if (meta.type === 'gift_delivered' || meta.type === 'claim_reminder') return claimStagesOn;
      if (meta.type === 'occasion_reminder' || meta.type === 'occasion_changed') return occasionsOn;
      if (meta.type === 'thank_you' || meta.type === 'share_ask') return thankYousOn;
      if (meta.type.startsWith('group_gift_')) return groupGiftsOn;
      if (meta.type === 'exchange_drawn') return secretSantaOn;
      if (meta.type === 'order_tracking') return emailTrackingOn;
      return true;
    }),
    [priceTrackingOn, claimStagesOn, occasionsOn, thankYousOn, groupGiftsOn, secretSantaOn, emailTrackingOn]
  );

  // One row per chat (a person, a group or a list's givers) and per active list.
  const muteRows = useMemo(() => {
    const chats = conversations.map((c) => {
      if (c.kind === 'group' || c.kind === 'list' || c.kind === 'gift' || c.kind === 'exchange') {
        return { key: 'mutedConversationIds' as const, id: c.id, label: chatDisplayName(c) };
      }
      const other = c.participants[0];
      const name = other
        ? `${other.givenName ?? ''} ${other.familyName ?? ''}`.trim() ||
          (other.displayName ? `@${other.displayName}` : 'Chat')
        : 'Chat';
      return { key: 'mutedConversationIds' as const, id: c.id, label: name };
    });
    const lists = [
      ...ownedLists.map((l) => ({ list: l, subtitle: 'Your list' })),
      ...sharedLists.map((l) => ({ list: l, subtitle: 'Shared with you' })),
    ]
      .filter(({ list }) => !list.isArchived)
      .map(({ list, subtitle }) => ({
        key: 'mutedListIds' as const,
        id: list.id,
        label: list.title || 'Untitled list',
        subtitle,
      }));
    return { chats, lists };
  }, [conversations, ownedLists, sharedLists]);

  const [draft, setDraft] = useState<NotificationPreferences>(() =>
    mergeNotificationPreferences(preferences)
  );
  const [permissionGranted, setPermissionGranted] = useState<boolean>(true);
  const [webPermission, setWebPermission] = useState<WebPushPermission>(() =>
    Platform.OS === 'web' ? WebPushService.permission() : 'unsupported'
  );
  const [saving, setSaving] = useState(false);

  const hasSavedRef = useRef(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  useEffect(() => {
    setDraft(mergeNotificationPreferences(preferences));
  }, [preferences]);

  useEffect(() => {
    NotificationService.getPermissionStatus()
      .then((status) => setPermissionGranted(status === 'granted'))
      .catch(() => setPermissionGranted(false));
  }, []);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(preferences),
    [draft, preferences]
  );

  const persistDraft = useCallback(
    /** Saves the given preferences. Returns whether it worked; shows an alert if not. */
    async (nextPrefs: NotificationPreferences): Promise<boolean> => {
      try {
        setSaving(true);
        await savePreferences(nextPrefs);
        posthog?.capture('notification_preferences_updated', {
          global_enabled: nextPrefs.globalEnabled,
          muted_lists: nextPrefs.mutedListIds.length,
          muted_conversations: nextPrefs.mutedConversationIds.length,
        });
        return true;
      } catch (err: any) {
        CrashLogger.error(err, 'NotificationSettingsScreen.persistDraft');
        Alert.alert('Save Issue', err?.message || 'Could not save notification preferences.');
        return false;
      } finally {
        setSaving(false);
      }
    },
    [savePreferences]
  );

  /** Saves unsaved changes before leaving the screen. */
  const handleBack = useCallback(async () => {
    if (isDirty && !hasSavedRef.current) {
      hasSavedRef.current = true;
      const ok = await persistDraft(draftRef.current);
      if (!ok) {
        hasSavedRef.current = false;
        return;
      }
    }
    navigation.goBack();
  }, [isDirty, navigation, persistDraft]);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: 'Notification Preferences',
      headerLeft: () => (
        <TouchableOpacity
          onPress={handleBack}
          style={styles.backButton}
          accessibilityLabel="Back and save"
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        >
          <FontAwesome5 name="arrow-left" size={18} color={colors.text} />
        </TouchableOpacity>
      ),
      headerRight: () =>
        saving ? (
          <View style={{ marginRight: 16 }}>
            <ActivityIndicator size="small" color={colors.primary} />
          </View>
        ) : isDirty ? (
          <TouchableOpacity onPress={handleBack} style={{ marginRight: 16 }}>
            <Text style={{ color: colors.primary, fontWeight: 'bold', fontSize: 15 }}>Save</Text>
          </TouchableOpacity>
        ) : null,
    });
  }, [navigation, colors, isDirty, saving, handleBack, styles.backButton]);

  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', async (e: any) => {
      if (!hasSavedRef.current && isDirty) {
        e.preventDefault();
        hasSavedRef.current = true;
        const ok = await persistDraft(draftRef.current);
        if (ok) {
          navigation.dispatch(e.data.action);
        } else {
          hasSavedRef.current = false;
        }
      }
    });
    return unsubscribe;
  }, [navigation, isDirty, persistDraft]);

  const updateEventConfig = (
    eventType: NotificationEventType,
    patch: Partial<NotificationEventConfig>
  ) => {
    setDraft((prev) => ({
      ...prev,
      events: {
        ...prev.events,
        [eventType]: {
          ...prev.events[eventType],
          ...patch,
        },
      },
    }));
  };

  const setNotify = (
    key: 'mutedListIds' | 'mutedConversationIds',
    id: string,
    notify: boolean
  ) => {
    setDraft((prev) => {
      const rest = prev[key].filter((existing) => existing !== id);
      return { ...prev, [key]: notify ? rest : [...rest, id] };
    });
  };

  const renderMuteSection = (
    title: string,
    description: string,
    rows: { key: 'mutedListIds' | 'mutedConversationIds'; id: string; label: string; subtitle?: string }[]
  ) =>
    rows.length === 0 ? null : (
      <View style={[styles.eventCard, !draft.globalEnabled && styles.eventCardDisabled]}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          {title}
        </Text>
        <Text style={[styles.eventDescription, { marginBottom: 6 }]}>{description}</Text>
        {rows.map((row) => {
          const notify = !draft[row.key].includes(row.id);
          return (
            <View key={row.id} style={styles.muteRow}>
              <View style={{ flex: 1, marginRight: 12 }}>
                <Text style={styles.muteLabel} numberOfLines={1}>
                  {row.label}
                </Text>
                {row.subtitle ? <Text style={styles.eventDescription}>{row.subtitle}</Text> : null}
              </View>
              <Switch
                value={notify}
                disabled={!draft.globalEnabled}
                onValueChange={(value) => setNotify(row.key, row.id, value)}
                accessibilityLabel={`Notifications for ${row.label}`}
                trackColor={{ false: colors.border, true: colors.primary + '80' }}
                thumbColor={notify ? colors.primary : colors.textDim}
              />
            </View>
          );
        })}
      </View>
    );

  /** Asks the OS for notification permission and records the answer. */
  const handleRequestPermission = async () => {
    const granted = await NotificationService.requestPermissions();
    posthog?.capture('notification_permission_requested', { granted, source: 'settings' });
    setPermissionGranted(granted);
    if (Platform.OS === 'web') {
      // Browsers can't open their settings for us; the card explains instead.
      if (granted) PushNotificationService.register();
      else setWebPermission(WebPushService.permission());
      return;
    }
    if (!granted) {
      Alert.alert(
        'Permissions Required',
        'Enable notifications in your device settings to receive system alerts.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open Settings', onPress: () => Linking.openSettings() },
        ]
      );
    }
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={true}
    >
      {!permissionGranted && Platform.OS === 'web' && (
        <WebPermissionCard
          styles={styles}
          colors={colors}
          support={WebPushService.support()}
          permission={webPermission}
          onTurnOn={handleRequestPermission}
        />
      )}

      {!permissionGranted && Platform.OS !== 'web' && (
        <View style={styles.permissionCard}>
          <FontAwesome5 name="exclamation-triangle" size={18} color={colors.danger} style={{ marginRight: 12 }} />
          <View style={{ flex: 1 }}>
            <Text style={styles.permissionTitle}>System Notifications Disabled</Text>
            <Text style={styles.permissionSubtitle}>
              Grant permission so Android can display alerts and action buttons outside the app.
            </Text>
            <TouchableOpacity style={styles.permissionBtn} onPress={handleRequestPermission}>
              <Text style={styles.permissionBtnText}>Enable System Notifications</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      <View style={styles.masterCard}>
        <View style={styles.masterRow}>
          <View style={{ flex: 1, marginRight: 12 }}>
            <Text style={styles.masterTitle}>Receive Event Notifications</Text>
            <Text style={styles.masterSubtitle}>
              Choose which updates you want to be notified about.
            </Text>
          </View>
          <Switch
            value={draft.globalEnabled}
            onValueChange={(value) => setDraft((prev) => ({ ...prev, globalEnabled: value }))}
            trackColor={{ false: colors.border, true: colors.primary + '80' }}
            thumbColor={draft.globalEnabled ? colors.primary : colors.textDim}
          />
        </View>
      </View>

      {visibleEventMeta.map((meta) => {
        const config = draft.events[meta.type];
        return (
          <View
            key={meta.type}
            style={[styles.eventCard, !draft.globalEnabled && styles.eventCardDisabled]}
          >
            <View style={styles.eventHeader}>
              <View style={[styles.iconCircle, config.enabled && { backgroundColor: colors.primary + '20' }]}>
                <FontAwesome5
                  name={meta.icon}
                  size={16}
                  color={config.enabled ? colors.primary : colors.textDim}
                />
              </View>

              <View style={{ flex: 1, marginHorizontal: 12 }}>
                <Text style={styles.eventTitle}>{meta.label}</Text>
                <Text style={styles.eventDescription}>{meta.description}</Text>
              </View>

              <Switch
                value={config.enabled}
                disabled={!draft.globalEnabled}
                onValueChange={(enabled) => updateEventConfig(meta.type, { enabled })}
                accessibilityLabel={`${meta.label} notifications`}
                trackColor={{ false: colors.border, true: colors.primary + '80' }}
                thumbColor={config.enabled ? colors.primary : colors.textDim}
              />
            </View>
          </View>
        );
      })}

      {renderMuteSection(
        'People',
        'Messages from each person. Turn one off to mute that chat.',
        muteRows.chats
      )}
      {renderMuteSection(
        'Lists',
        'Activity on each list: new items, members joining and claims.',
        muteRows.lists
      )}
    </ScrollView>
  );
};

/** Styles for this screen, built from the active theme's colors. */
/** Props for `WebPermissionCard`. */
interface WebPermissionCardProps {
  styles: ReturnType<typeof createStyles>;
  colors: ThemeColors;
  support: WebPushSupport;
  permission: WebPushPermission;
  onTurnOn: () => void;
}

/** Web version: why this browser isn't showing notifications, and what to do about it. */
const WebPermissionCard = ({ styles, colors, support, permission, onTurnOn }: WebPermissionCardProps) => {
  const { title, subtitle, canTurnOn } =
    support === 'needs-home-screen'
      ? {
          title: 'Add GiftList to your Home Screen',
          subtitle:
            'iPhone and iPad only send notifications to apps on the Home Screen. In Safari, tap Share, then Add to Home Screen, and open GiftList from there.',
          canTurnOn: false,
        }
      : support === 'unsupported'
        ? {
            title: 'Notifications Not Available',
            subtitle: 'This browser can’t show notifications. You’ll still see alerts while GiftList is open.',
            canTurnOn: false,
          }
        : permission === 'denied'
          ? {
              title: 'Notifications Blocked',
              subtitle:
                'This browser is blocking GiftList’s notifications. Allow them in the browser’s settings for this site (on iPhone: Settings › Notifications › GiftList), then come back.',
              canTurnOn: false,
            }
          : {
              title: 'Notifications Are Off',
              subtitle: 'Turn them on to get alerts even when GiftList is closed.',
              canTurnOn: true,
            };
  return (
    <View style={styles.permissionCard}>
      <FontAwesome5 name="exclamation-triangle" size={18} color={colors.danger} style={{ marginRight: 12 }} />
      <View style={{ flex: 1 }}>
        <Text style={styles.permissionTitle}>{title}</Text>
        <Text style={styles.permissionSubtitle}>{subtitle}</Text>
        {canTurnOn && (
          <TouchableOpacity style={styles.permissionBtn} onPress={onTurnOn} testID="web-notifications-turn-on">
            <Text style={styles.permissionBtnText}>Turn On Notifications</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 16, paddingBottom: 80 },
    backButton: { paddingHorizontal: 16, paddingVertical: 8 },
    permissionCard: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      backgroundColor: colors.card,
      borderColor: colors.danger,
      borderWidth: 1,
      borderRadius: 12,
      padding: 14,
      marginBottom: 14,
    },
    permissionTitle: { fontSize: 14, fontWeight: '700', color: colors.text, marginBottom: 4 },
    permissionSubtitle: { fontSize: 12, color: colors.textDim, lineHeight: 17, marginBottom: 10 },
    permissionBtn: {
      alignSelf: 'flex-start',
      backgroundColor: colors.danger,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 8,
    },
    permissionBtnText: { color: colors.onPrimary, fontSize: 12, fontWeight: '700' },
    masterCard: {
      backgroundColor: colors.card,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 12,
      padding: 16,
      marginBottom: 16,
    },
    masterRow: { flexDirection: 'row', alignItems: 'center' },
    masterTitle: { fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: 4 },
    masterSubtitle: { fontSize: 13, color: colors.textDim, lineHeight: 18 },
    eventCard: {
      backgroundColor: colors.card,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 12,
      padding: 14,
      marginBottom: 12,
    },
    eventCardDisabled: { opacity: 0.6 },
    eventHeader: { flexDirection: 'row', alignItems: 'center' },
    iconCircle: {
      width: 38,
      height: 38,
      borderRadius: 19,
      backgroundColor: colors.background,
      justifyContent: 'center',
      alignItems: 'center',
    },
    eventTitle: { fontSize: 15, fontWeight: '700', color: colors.text },
    eventDescription: { fontSize: 12, color: colors.textDim, marginTop: 2, lineHeight: 16 },
    sectionTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
    muteRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 44,
      paddingVertical: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    muteLabel: { fontSize: 15, fontWeight: '600', color: colors.text },
  });
