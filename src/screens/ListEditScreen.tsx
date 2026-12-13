import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  Switch,
  ActivityIndicator,
  Alert,
  TouchableOpacity,
} from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { FontAwesome5 } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useRoute, useNavigation } from '@react-navigation/native';
import { supabase } from '../api/supabase';
import { ListService } from '../services/ListService';
import { UserService } from '../services/UserService';
import { useAuth } from '../hooks/useAuth';
import { Button } from '../components/common/Button';
import { GiftList, UserProfile } from '../types/models';
import { RouteProp } from '@react-navigation/native';
import { AppStackParamList } from '../navigation/AppNavigator';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import { CrashLogger } from "../services/LoggingService";
import { SUPPORTED_RETAILERS, DEFAULT_PREFERRED_RETAILERS } from '../constants/retailers';
import { posthog } from '../config/posthog';
import { ShareService, sharerNameFor } from '../services/ShareService';

/**
 * ListEditScreen
 * ---------------------------------------------------------------------------
 * Owner-only settings screen for a single gift list: rename it, toggle
 * privacy (private vs. shareable-by-code), view/copy its share code, and see
 * who has joined it (participants).
 *
 * Navigation:
 * - Route: `AppStackParamList['ListEdit']` — expects `{ listId: string }` in
 *   `route.params`. Reached from `ListDetailScreen`'s header edit button
 *   (owner only).
 * - Produces: no return params; `navigation.goBack()` is called after a
 *   successful save or on Cancel.
 *
 * Business rules enforced here:
 * - Ownership is re-verified client-side after the list loads: if the
 *   signed-in user isn't `list.ownerId`, an alert is shown and the user is
 *   bounced back. This is a UX safeguard only — Supabase RLS on the `lists`
 *   table is what actually prevents a non-owner from persisting changes.
 * - List title is required (non-empty after trim) before saving.
 * - Toggling privacy off (`isPrivate -> false`, i.e. "shareable") causes
 *   `ListService.updateList` to (re)generate a share code server-side if one
 *   doesn't already exist; toggling privacy on clears the share code.
 * - `participants` are the list's non-owner members, loaded from the
 *   `list_members` table (filtered `neq('role', 'owner')`) and resolved to
 *   display profiles via `UserService.getUserProfiles`. Each participant is
 *   rendered keyed by `p.id` — this used to incorrectly reference a
 *   non-existent `p.uid` field on the `UserProfile` type (profiles use
 *   `id`, not `uid`, unlike the `User`/auth type), which silently rendered
 *   nothing/broke the key; verified fixed as of this pass.
 */
type ListEditScreenRouteProp = RouteProp<AppStackParamList, 'ListEdit'>;

export const ListEditScreen = () => {
  const route = useRoute<ListEditScreenRouteProp>();
  const navigation = useNavigation();
  const { user } = useAuth();
  const { listId } = route.params;

  const { colors } = useAppTheme();
  const styles = createStyles(colors);

  const [list, setList] = useState<GiftList | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  
  // Form State
  const [title, setTitle] = useState('');
  const [isPrivate, setIsPrivate] = useState(true);
  const [inheritStores, setInheritStores] = useState(true);
  const [selectedRetailers, setSelectedRetailers] = useState<string[]>([]);
  const [participants, setParticipants] = useState<UserProfile[]>([]);

  /**
   * Loads the list itself plus its non-owner participants.
   *
   * Participants are resolved in two steps because they live across two
   * tables: first the raw `user_id`s are fetched from `list_members`
   * (excluding the owner's own membership row), then those ids are batched
   * into a single `UserService.getUserProfiles` call to fetch display data
   * (name/email/photo) in one round trip rather than N+1 queries.
   *
   * If the list itself can't be found (e.g. it was deleted, or a stale
   * deep link), the user is alerted and sent back immediately.
   */
  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      const listData = await ListService.getList(listId);
      if (!listData) {
        Alert.alert('Error', 'List not found');
        navigation.goBack();
        return;
      }

      setList(listData);
      setTitle(listData.title);
      setIsPrivate(listData.isPrivate);
      setInheritStores(listData.inheritStorePreferences ?? true);
      setSelectedRetailers(
        listData.preferredRetailers && listData.preferredRetailers.length > 0
          ? listData.preferredRetailers
          : (user?.preferredRetailers && user.preferredRetailers.length > 0
              ? user.preferredRetailers
              : DEFAULT_PREFERRED_RETAILERS)
      );

      // Load participants from list_members
      const { data: members } = await supabase
        .from('list_members')
        .select('user_id')
        .eq('list_id', listId)
        .neq('role', 'owner');

      if (members && members.length > 0) {
        const uids = members.map((m: any) => m.user_id);
        const profiles = await UserService.getUserProfiles(uids);
        setParticipants(profiles);
      }
    } catch (error) {
      CrashLogger.error(error);
      Alert.alert('Error', 'Failed to load list details.');
    } finally {
      setLoading(false);
    }
  }, [listId, navigation, user]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const toggleRetailer = (domain: string) => {
    setSelectedRetailers((prev) =>
      prev.includes(domain) ? prev.filter((d) => d !== domain) : [...prev, domain]
    );
  };

  /**
   * Validates and persists title/privacy/store changes via
   * `ListService.updateList`.
   */
  const handleSave = async () => {
    if (!title.trim()) {
      Alert.alert('Error', 'List title cannot be empty');
      return;
    }

    try {
      setSaving(true);
      await ListService.updateList(listId, {
        title: title.trim(),
        isPrivate: isPrivate,
        // Keep the existing code; updateList only makes a new one when there is none.
        shareCode: list?.shareCode ?? undefined,
        inheritStorePreferences: inheritStores,
        preferredRetailers: inheritStores ? null : selectedRetailers,
      });
      posthog?.capture('list_updated', { is_private: isPrivate });
      Alert.alert('Success', 'List updated successfully');
      navigation.goBack();
    } catch (error) {
      CrashLogger.error(error);
      Alert.alert('Error', 'Failed to update list. Please try again.');
    } finally {
      setSaving(false);
    }
  };


  const isOwner = user?.uid === list?.ownerId;

  // Client-side ownership gate: once the list has finished loading, if the
  // signed-in user doesn't own it, bounce them back out with a permission
  // error. This is a UX-level guard only — actual enforcement of "only the
  // owner can edit" happens via Supabase RLS policies on `lists`, so a
  // malicious client bypassing this check still can't persist changes.
  useEffect(() => {
    // Only verify ownership once list is loaded
    if (!loading && list && !isOwner) {
      Alert.alert('Permission Denied', 'You do not have permission to edit this list.');
      navigation.goBack();
    }
  }, [loading, list, isOwner, navigation]);

  const copyToClipboard = async () => {
    if (list?.shareCode) {
      await Clipboard.setStringAsync(list.shareCode);
      posthog?.capture('share_code_copied');
      Alert.alert('Copied', 'Share code copied to clipboard');
    }
  };

  // Opens the system share sheet so the code (plus the tester invite link)
  // can be sent through any app, not just in-app messages.
  const shareList = () => {
    if (list?.shareCode) {
      ShareService.shareList({
        shareCode: list.shareCode,
        listTitle: list.title,
        sharerName: sharerNameFor(user),
        source: 'list_edit',
      });
    }
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <ScrollView 
      style={styles.container} 
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={true}
      nestedScrollEnabled={true}
      overScrollMode="always"
      bounces={true}
    >
      <View style={styles.section}>
        <Text style={styles.label}>List Title</Text>
        <View style={styles.inputContainer}>
          <FontAwesome5 name="edit" size={16} color={colors.textDim} style={styles.inputIcon} />
          <TextInput
            style={styles.input}
            value={title}
            onChangeText={setTitle}
            placeholder="Enter list title"
            placeholderTextColor={colors.textDim}
          />
        </View>
      </View>

      <View style={styles.section}>
        <View style={styles.row}>
          <View>
            <Text style={styles.label}>Privacy Settings</Text>
            <Text style={styles.subLabel}>
              {isPrivate ? 'This list is private' : 'This list is shareable'}
            </Text>
          </View>
          <Switch
            value={!isPrivate}
            onValueChange={(val) => setIsPrivate(!val)}
            trackColor={{ false: colors.border, true: colors.primary }}
            thumbColor={colors.switchThumb}
          />
        </View>
      </View>

      {/* Store Extractor Preferences Section */}
      <View style={styles.section}>
        <View style={styles.row}>
          <View style={{ flex: 1, marginRight: 10 }}>
            <Text style={styles.label}>Store Search Preferences</Text>
            <Text style={styles.subLabel}>
              {inheritStores
                ? 'Inheriting favorite stores from Account Settings'
                : 'Custom store selection for this list'}
            </Text>
          </View>
          <Switch
            value={inheritStores}
            onValueChange={setInheritStores}
            trackColor={{ false: colors.border, true: colors.primary }}
            thumbColor={colors.switchThumb}
          />
        </View>

        {!inheritStores && (
          <View style={styles.customStoresContainer}>
            <Text style={styles.storeSelectPrompt}>
              Choose which stores the product extractor prioritizes for gifts on this list:
            </Text>
            <View style={styles.chipsWrap}>
              {SUPPORTED_RETAILERS.map((retailer) => {
                const isSelected = selectedRetailers.includes(retailer.domain);
                return (
                  <TouchableOpacity
                    key={retailer.domain}
                    onPress={() => toggleRetailer(retailer.domain)}
                    style={[
                      styles.retailerChip,
                      isSelected && {
                        backgroundColor: colors.primary + '20',
                        borderColor: colors.primary,
                      },
                    ]}
                  >
                    <FontAwesome5
                      name={isSelected ? 'check-circle' : 'circle'}
                      size={12}
                      color={isSelected ? colors.primary : colors.textDim}
                      style={{ marginRight: 6 }}
                      solid={isSelected}
                    />
                    <Text
                      style={[
                        styles.retailerChipText,
                        { color: isSelected ? colors.primary : colors.text },
                      ]}
                    >
                      {retailer.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        )}
      </View>

      {!isPrivate && list?.shareCode && (
        <View style={styles.section}>
          <Text style={styles.label}>Share Code</Text>
          <View style={styles.shareCodeContainer}>
            <Text style={styles.shareCodeText}>{list.shareCode}</Text>
            <View style={styles.codeActions}>
              <TouchableOpacity
                onPress={copyToClipboard}
                style={styles.copyButton}
                accessibilityRole="button"
                accessibilityLabel="Copy share code"
              >
                <FontAwesome5 name="copy" size={18} color={colors.primary} />
                <Text style={styles.copyText}>Copy</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={shareList}
                style={styles.copyButton}
                accessibilityRole="button"
                accessibilityLabel="Share list outside the app"
              >
                <FontAwesome5 name="share-alt" size={18} color={colors.primary} />
                <Text style={styles.copyText}>Share</Text>
              </TouchableOpacity>
            </View>
          </View>
          <Text style={styles.hint}>
            Share this code with friends so they can view your list. Shared messages include a link to join the testers and get the app.
          </Text>
        </View>
      )}

      <View style={styles.section}>
        <Text style={styles.label}>Shared With ({participants.length})</Text>
        {participants.length > 0 ? (
          participants.map((p) => (
            <View key={p.id} style={styles.participantItem}>
              <View style={styles.avatarMini}>
                <Text style={styles.avatarText}>
                  {(p.displayName || p.email || '?').charAt(0).toUpperCase()}
                </Text>
              </View>
              <View>
                <Text style={styles.participantName}>{p.displayName || 'No Name'}</Text>
                <Text style={styles.participantEmail}>{p.email}</Text>
              </View>
            </View>
          ))
        ) : (
          <Text style={styles.emptyText}>No one has joined this list yet. :(</Text>
        )}
      </View>

      <View style={styles.footer}>
        <Button
          title="Save Changes"
          onPress={handleSave}
          loading={saving}
          icon="check"
        />
        <TouchableOpacity 
          style={styles.cancelLink}
          onPress={() => navigation.goBack()}
        >
          <Text style={styles.cancelLinkText}>Cancel</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
};

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    flexGrow: 1,
    padding: 20,
    paddingBottom: 100,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.background,
  },
  section: {
    backgroundColor: colors.card,
    borderRadius: 12,
    padding: 16,
    marginBottom: 20,
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  label: {
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 8,
    color: colors.text,
  },
  subLabel: {
    fontSize: 14,
    color: colors.textDim,
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    borderRadius: 8,
    paddingHorizontal: 12,
  },
  inputIcon: {
    marginRight: 10,
  },
  input: {
    flex: 1,
    height: 48,
    fontSize: 16,
    color: colors.text,
  },
  shareCodeContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 8,
    padding: 12,
    borderWidth: 1,
    marginTop: 8,
    backgroundColor: colors.card,
    borderColor: colors.border,
  },
  shareCodeText: {
    fontSize: 24,
    fontWeight: 'bold',
    letterSpacing: 2,
    color: colors.text,
  },
  codeActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  copyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  copyText: {
    marginLeft: 6,
    fontWeight: '600',
    color: colors.primary,
  },
  hint: {
    fontSize: 12,
    marginTop: 8,
    fontStyle: 'italic',
    color: colors.textDim,
  },
  participantItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  avatarMini: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
    backgroundColor: colors.border,
  },
  avatarText: {
    fontWeight: 'bold',
    fontSize: 16,
    color: colors.text,
  },
  participantName: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
  },
  participantEmail: {
    fontSize: 13,
    color: colors.textDim,
  },
  emptyText: {
    fontSize: 14,
    textAlign: 'center',
    marginTop: 10,
    color: colors.textDim,
  },
  footer: {
    marginTop: 10,
  },
  cancelLink: {
    marginTop: 16,
    alignItems: 'center',
  },
  cancelLinkText: {
    fontSize: 16,
    color: colors.textDim,
  },
  customStoresContainer: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  storeSelectPrompt: {
    fontSize: 13,
    color: colors.textDim,
    marginBottom: 10,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  retailerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  retailerChipText: {
    fontSize: 13,
    fontWeight: '500',
  },
});
