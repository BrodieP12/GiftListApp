import React, { useState } from 'react';
import { View, Text, StyleSheet, Alert } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { useAuth } from '../hooks/useAuth';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import { Button } from '../components/common/Button';
import { ConfirmationModal } from '../components/modals/Confirmation';
import { posthog } from '../config/posthog';

/** What the user types to confirm deleting their account. */
export const DELETE_CONFIRMATION_WORD = 'DELETE';

/**
 * AccountScreen (Profile → Settings → Account)
 * ---------------------------------------------------------------------------
 * Shows the signed-in email and lets the user permanently delete their
 * account, as Google Play requires for apps with sign-up. Deleting needs the
 * word DELETE typed into a confirmation box; on success the user is signed
 * out and lands on the sign-in screen.
 */
export const AccountScreen = () => {
  const { user, deleteAccount } = useAuth();
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [deleting, setDeleting] = useState(false);

  /** Deletes the account if the confirmation word was typed. */
  const handleConfirmDelete = async (typed?: string) => {
    if ((typed ?? '').trim().toUpperCase() !== DELETE_CONFIRMATION_WORD) {
      Alert.alert('Not Deleted', `Type ${DELETE_CONFIRMATION_WORD} to confirm.`);
      return;
    }
    setConfirmVisible(false);
    setDeleting(true);
    try {
      posthog?.capture('account_deleted');
      await deleteAccount();
      // Signing out unmounts this screen, so there is nothing more to do.
    } catch (error: any) {
      setDeleting(false);
      Alert.alert('Error', error?.message ?? "We couldn't delete your account. Please try again.");
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.section}>
        <Text style={styles.label}>Signed in as</Text>
        <Text style={styles.value}>{user?.email ?? ''}</Text>
        {user?.displayName ? <Text style={styles.subValue}>@{user.displayName}</Text> : null}
      </View>

      <View style={[styles.section, styles.dangerSection]}>
        <Text style={styles.dangerTitle}>Delete Account</Text>
        <Text style={styles.body}>
          This permanently deletes your account, your lists and their items, photos you uploaded,
          your claims, friends and messages. It can't be undone.
        </Text>
        <Button
          title="Delete My Account"
          variant="danger"
          icon="trash"
          loading={deleting}
          onPress={() => setConfirmVisible(true)}
        />
      </View>

      <ConfirmationModal
        visible={confirmVisible}
        title="Delete Account?"
        message={`Everything in your account will be deleted for good. Type ${DELETE_CONFIRMATION_WORD} to confirm.`}
        confirmText="Delete Forever"
        showInput
        inputPlaceholder={DELETE_CONFIRMATION_WORD}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmVisible(false)}
      />
    </ScrollView>
  );
};

/** Styles for `AccountScreen`, built from the active theme. */
const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 16, paddingBottom: 80 },
    section: {
      backgroundColor: colors.card,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 16,
      padding: 16,
      marginBottom: 16,
    },
    dangerSection: { borderColor: colors.danger },
    label: { fontSize: 13, color: colors.textDim, marginBottom: 4 },
    value: { fontSize: 16, fontWeight: '600', color: colors.text },
    subValue: { fontSize: 14, color: colors.textDim, marginTop: 2 },
    dangerTitle: { fontSize: 16, fontWeight: '700', color: colors.danger, marginBottom: 8 },
    body: { fontSize: 14, lineHeight: 20, color: colors.text, marginBottom: 16 },
  });
