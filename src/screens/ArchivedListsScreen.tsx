import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Alert, FlatList } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { useAuth } from '../hooks/useAuth';
import { useArchivedLists } from '../hooks/useLists';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import { ConfirmationModal } from '../components/modals/Confirmation';
import { CrashLogger } from '../services/LoggingService';
import { GiftList } from '../types/models';
import { posthog } from '../config/posthog';

/**
 * ArchivedListsScreen (Profile → Settings → Archived Lists)
 * ---------------------------------------------------------------------------
 * Lists the user has archived from the dashboard. Each can be restored (it
 * goes back on the dashboard with its items, members and claims) or deleted
 * for good after a confirmation.
 */
export const ArchivedListsScreen = () => {
  const { user } = useAuth();
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const { archivedLists, loading, restoreList, deleteList } = useArchivedLists(user?.uid);
  const [deleteTarget, setDeleteTarget] = useState<GiftList | null>(null);

  /** Puts a list back on the dashboard. */
  const handleRestore = async (list: GiftList) => {
    try {
      await restoreList(list.id);
      posthog?.capture('list_unarchived');
    } catch (error) {
      CrashLogger.error(error, 'ArchivedListsScreen.restore');
      Alert.alert('Error', 'Could not restore this list. Please try again.');
    }
  };

  /** Deletes the list staged in `deleteTarget` once the user confirms. */
  const handleConfirmDelete = async () => {
    const target = deleteTarget;
    setDeleteTarget(null);
    if (!target) return;
    try {
      await deleteList(target.id);
      posthog?.capture('list_deleted', { from: 'archive' });
    } catch (error) {
      CrashLogger.error(error, 'ArchivedListsScreen.delete');
      Alert.alert('Error', 'Could not delete this list. Please try again.');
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
    <View style={styles.container}>
      <FlatList
        data={archivedLists}
        keyExtractor={(list) => list.id}
        contentContainerStyle={styles.content}
        ListEmptyComponent={
          <Text style={styles.emptyText}>
            No archived lists. Lists you archive from My Lists appear here.
          </Text>
        }
        renderItem={({ item: list }) => (
          <View style={styles.row} testID={`archived-list-${list.id}`}>
            <View style={styles.rowText}>
              <Text style={styles.title} numberOfLines={1}>{list.title}</Text>
              {list.archivedAt ? (
                <Text style={styles.subtitle}>
                  Archived {new Date(list.archivedAt).toLocaleDateString()}
                </Text>
              ) : null}
            </View>
            <TouchableOpacity
              style={styles.action}
              onPress={() => handleRestore(list)}
              accessibilityRole="button"
              accessibilityLabel={`Restore ${list.title}`}
              testID={`restore-${list.id}`}
            >
              <FontAwesome5 name="undo" size={16} color={colors.primary} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.action}
              onPress={() => setDeleteTarget(list)}
              accessibilityRole="button"
              accessibilityLabel={`Delete ${list.title}`}
              testID={`delete-${list.id}`}
            >
              <FontAwesome5 name="trash" size={16} color={colors.danger} />
            </TouchableOpacity>
          </View>
        )}
      />

      <ConfirmationModal
        visible={deleteTarget !== null}
        title="Delete List"
        message={`Permanently delete "${deleteTarget?.title ?? ''}" and every item on it? This can't be undone.`}
        confirmText="Delete"
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </View>
  );
};

/** Styles for `ArchivedListsScreen`, built from the active theme. */
const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.background },
    content: { padding: 16, paddingBottom: 80 },
    emptyText: { textAlign: 'center', marginTop: 40, fontSize: 15, color: colors.textDim },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.card,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 12,
      padding: 14,
      marginBottom: 10,
    },
    rowText: { flex: 1, marginRight: 8 },
    title: { fontSize: 16, fontWeight: '600', color: colors.text },
    subtitle: { fontSize: 12, color: colors.textDim, marginTop: 2 },
    action: { padding: 10 },
  });
