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
  Image,
} from 'react-native';
import { KeyboardSafeScrollView } from '../components/common/KeyboardSafeView';
import * as ImagePicker from 'expo-image-picker';
import { ScrollView } from 'react-native-gesture-handler';
import { FontAwesome5 } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useRoute, useNavigation } from '@react-navigation/native';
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
import { FeatureFlags, useFlag } from '../hooks/useFlag';
import { OccasionSection, OccasionValue } from '../components/lists/OccasionSection';
import { MemberDate } from '../components/lists/MemberDate';
import { ShareService, sharerNameFor } from '../services/ShareService';
import { ImageUploadError, ImageUploadService, isStoredItemImage } from '../services/ImageUploadService';
import { usePhotoUploads } from '../hooks/usePhotoUploads';

/**
 * ListEditScreen
 * ---------------------------------------------------------------------------
 * Owner-only settings screen for a single gift list: give it a cover photo
 * (so lists are easy to tell apart on the dashboard), rename it, toggle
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
 * - A newly picked cover photo stays on the device until Save, then goes
 *   through the `moderation` Edge Function like item photos (logged with
 *   source `ListEdit`); the database only accepts stored photos (018).
 * - Saving keeps the list's current share code, so codes already sent to
 *   people keep working. Making a sharable list private clears the code;
 *   making it sharable again gives it a new one.
 * - "Refine Link Details" either follows the account setting (stored as
 *   null) or is this list's own on/off choice.
 * - `participants` are the list's non-owner members
 *   (`ListService.getMembers`), resolved to display profiles via
 *   `UserService.getUserProfiles`. The owner can remove a participant, which
 *   also releases that person's claims on the list. On a list with an
 *   occasion, each participant can have their own day (`MemberDate`), saved
 *   with the rest of the form.
 */
type ListEditScreenRouteProp = RouteProp<AppStackParamList, 'ListEdit'>;

/** Owner-only list settings screen; see the file comment above. */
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
  // Refine: follow the account setting, or this list's own choice.
  const [inheritRefine, setInheritRefine] = useState(true);
  const [refineOn, setRefineOn] = useState(false);
  const accountRefineOn = user?.autoRefineDetails ?? false;
  const [participants, setParticipants] = useState<UserProfile[]>([]);
  // The days set for particular people, by user id: as on the form, and as stored.
  const [memberDates, setMemberDates] = useState<Record<string, string | null>>({});
  const [savedMemberDates, setSavedMemberDates] = useState<Record<string, string | null>>({});
  // The cover photo: stored (a URL), newly picked (a local file) or none.
  const [coverPhoto, setCoverPhoto] = useState<string | null>(null);
  // The day the list is for (the occasions flag).
  const occasionsOn = useFlag(FeatureFlags.occasions);
  const [occasion, setOccasion] = useState<OccasionValue>({ kind: null, date: null, repeats: false, reminders: true });
  // Under-13 accounts may add a cover only while a PostHog flag allows it;
  // without it they can still remove one the list has.
  const canAddCover = usePhotoUploads().listCovers;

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
      setCoverPhoto(listData.coverPhotoUrl ?? null);
      setOccasion({
        kind: listData.occasionKind ?? null,
        date: listData.occasionDate ?? null,
        repeats: !!listData.occasionRepeats,
        reminders: listData.occasionReminders !== false,
      });
      setIsPrivate(listData.isPrivate);
      setInheritStores(listData.inheritStorePreferences ?? true);
      setSelectedRetailers(
        listData.preferredRetailers && listData.preferredRetailers.length > 0
          ? listData.preferredRetailers
          : (user?.preferredRetailers && user.preferredRetailers.length > 0
              ? user.preferredRetailers
              : DEFAULT_PREFERRED_RETAILERS)
      );

      setInheritRefine(listData.autoRefineDetails == null);
      setRefineOn(listData.autoRefineDetails ?? user?.autoRefineDetails ?? false);

      const members = await ListService.getMembers(listId);
      const dates = Object.fromEntries(members.map((m) => [m.userId, m.celebrateOn]));
      setMemberDates(dates);
      setSavedMemberDates(dates);
      const memberIds = members.map((m) => m.userId);
      setParticipants(memberIds.length > 0 ? await UserService.getUserProfiles(memberIds) : []);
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

  /**
   * Asks the owner to confirm, then removes `participant` from the list.
   */
  const confirmRemoveParticipant = (participant: UserProfile) => {
    const name = participant.displayName || participant.email || 'this person';
    Alert.alert(
      'Remove from List',
      `Remove ${name}? They'll stop seeing this list and anything they claimed on it will be released.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            try {
              await ListService.removeMember(listId, participant.id);
              setParticipants((prev) => prev.filter((p) => p.id !== participant.id));
              posthog?.capture('list_member_removed');
            } catch (error) {
              CrashLogger.error(error, 'ListEditScreen.removeParticipant');
              Alert.alert('Error', 'Could not remove this person. Please try again.');
            }
          },
        },
      ]
    );
  };

  /** Adds or removes a retailer from this list's custom store selection. */
  const toggleRetailer = (domain: string) => {
    setSelectedRetailers((prev) =>
      prev.includes(domain) ? prev.filter((d) => d !== domain) : [...prev, domain]
    );
  };

  /**
   * Validates and persists title/privacy/store changes via
   * `ListService.updateList`.
   */
  /**
   * Opens the photo picker (cropped wide) for the cover photo. No permission
   * is requested first; see ItemFormScreen.handlePickImage.
   */
  const handlePickCover = async () => {
    let result: ImagePicker.ImagePickerResult;
    try {
      result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [16, 9],
        quality: 0.8,
      });
    } catch (err) {
      Alert.alert('Could not open photos', err instanceof Error ? err.message : 'Please try again.');
      return;
    }
    if (!result.canceled) setCoverPhoto(result.assets[0].uri);
  };

  /**
   * The cover photo to save: uploads a newly picked one through moderation.
   * Returns `undefined` (after telling the user) if that failed, so the save
   * stops; a flagged photo is taken off the form.
   */
  const uploadCoverIfNeeded = async (): Promise<string | null | undefined> => {
    if (!coverPhoto || isStoredItemImage(coverPhoto)) return coverPhoto;
    try {
      return await ImageUploadService.uploadItemImage(coverPhoto, 'ListEdit', 'list_cover');
    } catch (error) {
      const flagged = error instanceof ImageUploadError && error.reason === 'nsfw';
      if (flagged) setCoverPhoto(list?.coverPhotoUrl ?? null);
      Alert.alert(
        flagged ? 'Photo Not Allowed' : 'Photo Upload Failed',
        error instanceof ImageUploadError ? error.message : 'Failed to upload the photo. Please try again.',
      );
      return undefined;
    }
  };

  const handleSave = async () => {
    if (!title.trim()) {
      Alert.alert('Error', 'List title cannot be empty');
      return;
    }
    if (occasionsOn && occasion.kind && !occasion.date) {
      Alert.alert('Pick a date', 'Choose the day for this occasion, or pick “No date”.');
      return;
    }

    try {
      setSaving(true);
      const coverPhotoUrl = await uploadCoverIfNeeded();
      if (coverPhotoUrl === undefined) return;
      await ListService.updateList(listId, {
        ...(coverPhotoUrl !== (list?.coverPhotoUrl ?? null) ? { coverPhotoUrl } : {}),
        title: title.trim(),
        isPrivate: isPrivate,
        // Keep the current code: without it a new one would be made on every
        // save, and codes already sent to people would stop working.
        shareCode: list?.shareCode ?? null,
        inheritStorePreferences: inheritStores,
        preferredRetailers: inheritStores ? null : selectedRetailers,
        autoRefineDetails: inheritRefine ? null : refineOn,
        ...(occasionsOn ? {
          occasionKind: occasion.kind,
          occasionDate: occasion.date,
          occasionRepeats: occasion.repeats,
          occasionReminders: occasion.reminders,
        } : {}),
      });
      if (occasionsOn) {
        const changed = participants.filter((p) => (memberDates[p.id] ?? null) !== (savedMemberDates[p.id] ?? null));
        await Promise.all(changed.map((p) => ListService.setMemberDate(listId, p.id, memberDates[p.id] ?? null)));
        if (changed.length > 0) posthog?.capture('member_dates_set', { count: changed.length });
      }
      if (occasionsOn && (occasion.kind ?? null) !== (list?.occasionKind ?? null)) {
        posthog?.capture('occasion_set', { kind: occasion.kind ?? 'none', repeats: occasion.repeats });
      }
      posthog?.capture('list_updated', { is_private: isPrivate, has_cover_photo: Boolean(coverPhotoUrl) });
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

  /** Copies the share code to the clipboard. */
  const copyToClipboard = async () => {
    if (list?.shareCode) {
      await Clipboard.setStringAsync(list.shareCode);
      posthog?.capture('share_code_copied', { source: 'list_edit' });
      Alert.alert('Copied', 'Share code copied to clipboard');
    }
  };

  // Opens the system share sheet so the code (plus the website link)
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
    <KeyboardSafeScrollView 
      style={styles.container} 
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={true}
      nestedScrollEnabled={true}
      overScrollMode="always"
      bounces={true}
    >
      {(canAddCover || coverPhoto) && (
      <View style={styles.section}>
        <Text style={styles.label}>Cover Photo</Text>
        <Text style={[styles.subLabel, { marginBottom: 12 }]}>
          Helps you and the people you share with tell your lists apart.
        </Text>
        {coverPhoto ? (
          <>
            <Image
              source={{ uri: coverPhoto }}
              style={styles.coverPreview}
              accessibilityLabel="List cover photo"
              accessibilityIgnoresInvertColors
            />
            <View style={styles.coverActions}>
              {canAddCover ? (
                <TouchableOpacity
                  style={styles.coverAction}
                  onPress={handlePickCover}
                  disabled={saving}
                  accessibilityRole="button"
                >
                  <FontAwesome5 name="image" size={13} color={colors.primary} style={{ marginRight: 6 }} />
                  <Text style={[styles.coverActionText, { color: colors.primary }]}>Change Photo</Text>
                </TouchableOpacity>
              ) : <View />}
              <TouchableOpacity
                style={styles.coverAction}
                onPress={() => setCoverPhoto(null)}
                disabled={saving}
                accessibilityRole="button"
              >
                <FontAwesome5 name="trash-alt" size={13} color={colors.danger} style={{ marginRight: 6 }} />
                <Text style={[styles.coverActionText, { color: colors.danger }]}>Remove Photo</Text>
              </TouchableOpacity>
            </View>
          </>
        ) : (
          <TouchableOpacity
            style={styles.coverAdd}
            onPress={handlePickCover}
            disabled={saving}
            accessibilityRole="button"
          >
            <FontAwesome5 name="camera" size={24} color={colors.textDim} style={{ marginBottom: 6 }} />
            <Text style={[styles.coverActionText, { color: colors.textDim }]}>Add Cover Photo</Text>
          </TouchableOpacity>
        )}
      </View>
      )}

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

      {occasionsOn && (
        <View style={styles.section}>
          <OccasionSection
            value={occasion}
            onChange={setOccasion}
            listTitle={title}
            ownerName={user?.givenName || user?.displayName}
            isPrivate={isPrivate}
          />
        </View>
      )}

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

      <View style={styles.section}>
        <View style={styles.row}>
          <View style={{ flex: 1, marginRight: 10 }}>
            <Text style={styles.label}>Refine Link Details</Text>
            <Text style={styles.subLabel}>
              {inheritRefine
                ? `Using your account setting (${accountRefineOn ? 'on' : 'off'})`
                : 'Custom setting for this list'}
            </Text>
          </View>
          <Switch
            value={inheritRefine}
            onValueChange={(value) => {
              setInheritRefine(value);
              if (!value) setRefineOn(accountRefineOn);
            }}
            trackColor={{ false: colors.border, true: colors.primary }}
            thumbColor={colors.switchThumb}
            accessibilityLabel="Use account setting for Refine"
          />
        </View>

        {!inheritRefine && (
          <View style={[styles.row, styles.customStoresContainer]}>
            <View style={{ flex: 1, marginRight: 10 }}>
              <Text style={styles.refineRowTitle}>Refine every time</Text>
              <Text style={styles.storeSelectPrompt}>
                Tidy up the name and description whenever you fill in an item on this list from a link.
              </Text>
            </View>
            <Switch
              value={refineOn}
              onValueChange={setRefineOn}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor={colors.switchThumb}
              accessibilityLabel="Refine every time on this list"
            />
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
            Share this code with friends so they can view your list. Shared messages include a link to get the app.
          </Text>
        </View>
      )}

      <View style={styles.section}>
        <Text style={styles.label}>Shared With ({participants.length})</Text>
        {occasionsOn && occasion.kind && occasion.date && participants.length > 0 && (
          <Text style={styles.subLabel}>
            Celebrating with someone on another day? Set it here, and you’ll see what they gave the day after.
          </Text>
        )}
        {participants.length > 0 ? (
          participants.map((p) => (
            <View key={p.id} style={styles.participantItem}>
              <View style={styles.avatarMini}>
                <Text style={styles.avatarText}>
                  {(p.displayName || p.email || '?').charAt(0).toUpperCase()}
                </Text>
              </View>
              <View style={styles.participantInfo}>
                <Text style={styles.participantName}>{p.displayName || 'No Name'}</Text>
                <Text style={styles.participantEmail}>{p.email}</Text>
                {occasionsOn && occasion.kind && occasion.date && (
                  <MemberDate
                    name={p.givenName || p.displayName || 'this person'}
                    occasionDate={occasion.date}
                    occasionRepeats={occasion.repeats}
                    value={memberDates[p.id] ?? null}
                    onChange={(date) => setMemberDates((all) => ({ ...all, [p.id]: date }))}
                  />
                )}
              </View>
              <TouchableOpacity
                onPress={() => confirmRemoveParticipant(p)}
                style={styles.removeParticipant}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${p.displayName || p.email} from this list`}
              >
                <FontAwesome5 name="user-minus" size={16} color={colors.danger} />
              </TouchableOpacity>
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
    </KeyboardSafeScrollView>
  );
};

/** Styles for this screen, built from the active theme's colors. */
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
  coverPreview: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: 10,
    backgroundColor: colors.surfaceMuted,
  },
  coverActions: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 },
  coverAction: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4 },
  coverActionText: { fontSize: 14, fontWeight: '600' },
  coverAdd: {
    height: 120,
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.border,
    justifyContent: 'center',
    alignItems: 'center',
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
  participantInfo: {
    flex: 1,
  },
  removeParticipant: {
    padding: 8,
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
  refineRowTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
    marginBottom: 4,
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
