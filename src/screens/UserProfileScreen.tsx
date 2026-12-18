import React, { useState, useLayoutEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  TextInput,
  Alert,
} from 'react-native';
import { KeyboardSafeScrollView } from '../components/common/KeyboardSafeView';
import { ScrollView } from 'react-native-gesture-handler';
import { FontAwesome5 } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useAuth } from '../hooks/useAuth';
import { usePhotoUploads } from '../hooks/usePhotoUploads';
import { Button } from '../components/common/Button';
import Constants from 'expo-constants';
import { useFeedback } from '../theme/FeedbackContext';
import { useAppUpdate } from '../hooks/useAppUpdate';
import { UpdateModal } from '../components/common/UpdateModal';
import { OtaUpdateStatus } from '../components/common/OtaUpdateStatus';
import { WhatsNewModal } from '../components/common/WhatsNewModal';
import { RELEASE_NOTES } from '../constants/releaseNotes';
import { FeatureFlags, useFlag } from '../hooks/useFlag';
import ProfileImage from '../components/common/ProfileImage';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import { UserService, normalizeUsername } from '../services/UserService';
import { CrashLogger } from '../services/LoggingService';
import { posthog } from '../config/posthog';
import { ImageUploadError, ImageUploadService } from '../services/ImageUploadService';

/**
 * UserProfileScreen
 * ---------------------------------------------------------------------------
 * The "Profile" tab: a read-only summary of the signed-in user's identity
 * (avatar, name, email), plus account actions (logout) and a way to submit
 * in-app feedback.
 *
 * Navigation:
 * - Route: `AppStackParamList['UserProfileScreen']`, no params — this is the
 *   sole screen in the Profile tab's stack.
 * - No forward navigation; "Logout" clears the Supabase Auth session via
 *   `useAuth().logout()`, and (as with login) the resulting auth-state
 *   change is what actually swaps the app back to the unauthenticated Auth
 *   stack — this screen never calls `navigation.navigate` itself.
 *
 * Notes:
 * - The editable fields are the profile photo (tap the avatar) and the
 *   @username (Account section), which friends use to find you. Uniqueness
 *   is enforced by the database. Photos are moderated and stored by the
 *   `profile-photo` Edge Function (see ImageUploadService).
 * - This screen intentionally does NOT expose edit fields for compliance
 *   data (birthday, minor/parent-email, GDPR/terms acceptance) — those are
 *   captured once at signup (see CreateProfile) and are not editable here.
 * - Feedback submission UI lives in a separate modal opened via
 *   `useFeedback().openFeedback()` (see theme/FeedbackContext +
 *   FeedbackService) rather than being inlined into this screen.
 */
export const UserProfileScreen = () => {
  const navigation = useNavigation<any>();
  const route = useRoute();
  const { user, logout, updateUsername, updatePhotoURL } = useAuth();
  const [savingPhoto, setSavingPhoto] = useState(false);
  const [usernameDraft, setUsernameDraft] = useState(user?.displayName ?? '');
  const [savingUsername, setSavingUsername] = useState(false);
  const { openFeedback } = useFeedback();
  const { isChecking, updateInfo, checkForUpdates, openUpdate } = useAppUpdate();
  const notificationsEnabled = useFlag(FeatureFlags.notifications);
  const [updateModalVisible, setUpdateModalVisible] = useState(false);
  const [whatsNewVisible, setWhatsNewVisible] = useState(false);
  const { colors } = useAppTheme();
  const styles = createStyles(colors);

  // Top-right gear icon in the header opens the Settings grid
  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <TouchableOpacity
          onPress={() => navigation.navigate('Settings')}
          style={{ marginRight: 16, padding: 6 }}
          accessibilityLabel="Settings"
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <FontAwesome5 name="cog" size={20} color={colors.text} />
        </TouchableOpacity>
      ),
    });
  }, [navigation, colors]);

  const fullName = `${user?.givenName || ''} ${user?.familyName || ''}`.trim() || user?.displayName || 'User';
  const appVersion = Constants.expoConfig?.version ?? '1.0.0';
  const draftHandle = normalizeUsername(usernameDraft);

  /**
   * Opens the system photo picker (cropped to a square) and makes the chosen
   * photo the profile photo. No permission is requested first: the picker
   * hands back only the photo the user chooses (see ItemFormScreen).
   */
  const choosePhoto = async () => {
    let result: ImagePicker.ImagePickerResult;
    try {
      result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });
    } catch (err) {
      Alert.alert('Could not open photos', err instanceof Error ? err.message : 'Please try again.');
      return;
    }
    if (result.canceled) return;

    setSavingPhoto(true);
    try {
      updatePhotoURL(await ImageUploadService.uploadProfilePhoto(result.assets[0].uri, route.name));
      posthog?.capture('profile_photo_updated', { replaced: Boolean(user?.photoURL) });
    } catch (error) {
      const isUploadError = error instanceof ImageUploadError;
      Alert.alert(
        isUploadError && (error.reason === 'nsfw' || error.reason === 'not_allowed') ? 'Photo Not Allowed' : 'Photo Upload Failed',
        isUploadError ? error.message : 'Failed to upload the photo. Please try again.',
      );
    } finally {
      setSavingPhoto(false);
    }
  };

  /** Removes the profile photo; initials show instead. */
  const removePhoto = async () => {
    setSavingPhoto(true);
    try {
      await ImageUploadService.removeProfilePhoto();
      updatePhotoURL(null);
      posthog?.capture('profile_photo_removed');
    } catch {
      Alert.alert('Could Not Remove Photo', 'Please try again.');
    } finally {
      setSavingPhoto(false);
    }
  };

  // Accounts of children under 13 can add a profile photo only while the
  // PostHog flag allows it (the profile-photo function checks it too); they
  // can always remove one they have.
  const canChoosePhoto = usePhotoUploads().profilePhoto;
  const canEditPhoto = canChoosePhoto || Boolean(user?.photoURL);

  /** Tapping the avatar: choose a photo, or remove the current one. */
  const handleAvatarPress = () => {
    if (!user?.photoURL) {
      choosePhoto();
      return;
    }
    Alert.alert('Profile Photo', undefined, [
      ...(canChoosePhoto ? [{ text: 'Choose New Photo', onPress: choosePhoto }] : []),
      { text: 'Remove Photo', style: 'destructive' as const, onPress: removePhoto },
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  };

  /** Validates and saves a new username. */
  const handleSaveUsername = async () => {
    if (!user) return;
    setSavingUsername(true);
    try {
      await UserService.updateUsername(user.uid, draftHandle);
      updateUsername(draftHandle);
      posthog?.capture('username_changed');
      setUsernameDraft(draftHandle);
      Alert.alert('Saved', `Your username is now @${draftHandle}.`);
    } catch (error: any) {
      CrashLogger.error(error, 'UserProfileScreen.saveUsername');
      Alert.alert('Could Not Save', error?.message || 'Please try again.');
    } finally {
      setSavingUsername(false);
    }
  };

  return (
    <KeyboardSafeScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={true}
      nestedScrollEnabled={true}
      overScrollMode="always"
      bounces={true}
    >
      <View style={styles.header}>
        <View>
          <ProfileImage
            email={user?.email ?? ''}
            givenName={user?.givenName ?? ''}
            familyName={user?.familyName ?? ''}
            photoURL={user?.photoURL}
            size={100}
            onPress={savingPhoto || !canEditPhoto ? undefined : handleAvatarPress}
            accessibilityLabel={user?.photoURL ? 'Change profile photo' : 'Add profile photo'}
          />
          {!canEditPhoto ? null : savingPhoto ? (
            <View style={styles.avatarBusy} pointerEvents="none">
              <ActivityIndicator color={colors.onPrimary} />
            </View>
          ) : (
            <View style={styles.avatarBadge} pointerEvents="none">
              <FontAwesome5 name="camera" size={12} color={colors.onPrimary} />
            </View>
          )}
        </View>
        <Text style={styles.userName}>{fullName}</Text>
        {user?.displayName ? <Text style={styles.userEmail}>@{user.displayName}</Text> : null}
        <Text style={styles.userEmail}>{user?.email}</Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Settings</Text>
        <Text style={styles.description}>
          {notificationsEnabled
            ? 'Store links, appearance and notifications.'
            : 'Store links and appearance.'}
        </Text>
        <Button
          title="Settings"
          variant="secondary"
          onPress={() => navigation.navigate('Settings')}
          icon="cog"
          style={styles.button}
        />
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Account</Text>
        <Text style={styles.description}>
          {user?.displayName
            ? 'Friends can find you by your username or email.'
            : 'Pick a username so friends can find you.'}
        </Text>
        <View style={styles.usernameRow}>
          <Text style={styles.atSign}>@</Text>
          <TextInput
            style={styles.usernameInput}
            value={usernameDraft}
            onChangeText={setUsernameDraft}
            placeholder="username"
            placeholderTextColor={colors.textDim}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={31}
            accessibilityLabel="Username"
          />
        </View>
        <Button
          title="Save Username"
          onPress={handleSaveUsername}
          loading={savingUsername}
          disabled={!draftHandle || draftHandle === normalizeUsername(user?.displayName ?? '')}
          icon="at"
          style={[styles.button, { marginBottom: 12 }]}
        />
        <Button title="Logout" variant="danger" onPress={logout} icon="sign-out-alt" style={styles.button} />
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Support</Text>
        <Text style={styles.description}>Have an issue or suggestion? We'd love to hear from you!</Text>
        <Button title="Send Feedback" onPress={openFeedback} icon="comment-dots" style={styles.button} />
      </View>

      <View style={styles.footer}>
        <TouchableOpacity
          style={styles.versionButton}
          onPress={() => {
            posthog?.capture('whats_new_opened', { source: 'profile' });
            setWhatsNewVisible(true);
          }}
          accessibilityRole="button"
          accessibilityLabel={`GiftListApp version ${appVersion}. See what's new`}
          hitSlop={{ top: 8, bottom: 8, left: 12, right: 12 }}
        >
          <Text style={styles.version}>GiftListApp v{appVersion}</Text>
          <Text style={styles.whatsNewLink}>What's new</Text>
        </TouchableOpacity>

        {isChecking ? (
          <View style={styles.updateStatusRow}>
            <ActivityIndicator size="small" color={colors.textDim} style={styles.spinner} />
            <Text style={styles.updateStatusText}>Checking for updates...</Text>
          </View>
        ) : updateInfo?.isAvailable ? (
          <TouchableOpacity
            style={styles.updateAvailableBadge}
            onPress={() => setUpdateModalVisible(true)}
            activeOpacity={0.8}
          >
            <FontAwesome5 name="arrow-circle-up" size={13} color={colors.primary} />
            <Text style={styles.updateAvailableText}>
              Update available (v{updateInfo.latestVersion}) • Tap to view
            </Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={styles.updateStatusRow}
            onPress={checkForUpdates}
            activeOpacity={0.7}
          >
            <FontAwesome5 name="check-circle" size={12} color={colors.textDim} />
            <Text style={styles.updateStatusText}>Up to date • Tap to check</Text>
          </TouchableOpacity>
        )}

        <OtaUpdateStatus />
      </View>

      <WhatsNewModal
        visible={whatsNewVisible}
        notes={RELEASE_NOTES}
        onClose={() => setWhatsNewVisible(false)}
      />

      <UpdateModal
        visible={updateModalVisible}
        updateInfo={updateInfo}
        onClose={() => setUpdateModalVisible(false)}
        onUpdate={() => {
          setUpdateModalVisible(false);
          openUpdate();
        }}
      />
    </KeyboardSafeScrollView>
  );
};

/** Styles for this screen, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, padding: 20, paddingBottom: 60, alignItems: 'center' },
  header: { alignItems: 'center', marginBottom: 30, marginTop: 20 },
  avatarBadge: {
    position: 'absolute', right: 0, bottom: 0, width: 30, height: 30, borderRadius: 15,
    backgroundColor: colors.primary, borderWidth: 2, borderColor: colors.background,
    justifyContent: 'center', alignItems: 'center',
  },
  avatarBusy: {
    ...StyleSheet.absoluteFillObject, borderRadius: 50,
    backgroundColor: colors.mediaControl, justifyContent: 'center', alignItems: 'center',
  },
  userName: { fontSize: 24, fontWeight: 'bold', marginTop: 16, color: colors.text },
  userEmail: { fontSize: 16, marginTop: 4, color: colors.textDim },
  section: {
    width: '100%', backgroundColor: colors.card, borderRadius: 16,
    padding: 20, marginBottom: 20, shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 10, elevation: 3,
  },
  sectionTitle: { fontSize: 18, fontWeight: 'bold', marginBottom: 12, color: colors.text },
  description: { fontSize: 14, marginBottom: 16, lineHeight: 20, color: colors.textDim },
  button: { width: '100%' },
  usernameRow: {
    flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.border,
    borderRadius: 12, paddingHorizontal: 12, height: 48, marginBottom: 12,
  },
  atSign: { fontSize: 16, color: colors.textDim, marginRight: 4 },
  usernameInput: { flex: 1, fontSize: 16, color: colors.text, height: '100%' },
  footer: { marginTop: 20, marginBottom: 40, alignItems: 'center' },
  versionButton: { alignItems: 'center', marginBottom: 6, paddingVertical: 4 },
  version: { fontSize: 13, fontWeight: '500', color: colors.text },
  whatsNewLink: { fontSize: 12, fontWeight: '600', color: colors.primary, marginTop: 2 },
  updateStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingHorizontal: 8,
    gap: 6,
  },
  spinner: {
    marginRight: 2,
    transform: [{ scale: 0.75 }],
  },
  updateStatusText: {
    fontSize: 12,
    color: colors.textDim,
  },
  updateAvailableBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary + '18',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.primary + '33',
    gap: 6,
    marginTop: 2,
  },
  updateAvailableText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
  },
});
