/**
 * WhatsNewModal.tsx
 *
 * Scrollable dialog listing release notes: the latest release once after an
 * update, or the full history from the version number on the Profile tab.
 */

import React from 'react';
import { Modal, View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { Button } from './Button';
import { useAppTheme, ThemeColors } from '../../theme/ThemeContext';
import { ReleaseNote, noteKey } from '../../constants/releaseNotes';

/** Props for `WhatsNewModal`. */
interface WhatsNewModalProps {
  visible: boolean;
  notes: ReleaseNote[];
  onClose: () => void;
  /** Shown under the list when set, e.g. to open the full history from the launch pop-up. */
  onShowAll?: () => void;
}

/** Formats a `YYYY-MM-DD` release date in the user's locale, without time-zone shifts. */
const formatDate = (isoDate: string): string => {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
};

/** Shows release notes: the latest after an update, or the full history. */
export const WhatsNewModal = ({ visible, notes, onClose, onShowAll }: WhatsNewModalProps) => {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.container}>
          <View style={styles.iconContainer}>
            <FontAwesome5 name="gift" size={28} color={colors.primary} />
          </View>
          <Text style={styles.title} accessibilityRole="header">
            What's New
          </Text>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator
          >
            {notes.map((note, index) => (
              <View
                key={noteKey(note)}
                style={[styles.release, index > 0 && styles.releaseDivider]}
                accessible
              >
                <View style={styles.releaseHeader}>
                  <View style={styles.versionBadge}>
                    <Text style={styles.versionBadgeText}>v{note.version}</Text>
                  </View>
                  <Text style={styles.date}>{formatDate(note.date)}</Text>
                </View>
                <Text style={styles.releaseTitle}>{note.title}</Text>
                {note.highlights.map((line) => (
                  <View key={line} style={styles.bulletRow}>
                    <Text style={styles.bullet}>•</Text>
                    <Text style={styles.bulletText}>{line}</Text>
                  </View>
                ))}
              </View>
            ))}
          </ScrollView>

          <Button title="Got it" onPress={onClose} style={styles.closeButton} />
          {onShowAll && (
            <TouchableOpacity
              style={styles.linkButton}
              onPress={onShowAll}
              accessibilityRole="button"
              accessibilityLabel="See all past updates"
            >
              <Text style={styles.linkText}>See all past updates</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </Modal>
  );
};

/** Styles for this screen, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: colors.overlayStrong,
      justifyContent: 'center',
      alignItems: 'center',
      padding: 24,
    },
    container: {
      width: '100%',
      maxWidth: 400,
      maxHeight: '85%',
      backgroundColor: colors.card,
      borderRadius: 20,
      padding: 24,
      alignItems: 'center',
      shadowColor: colors.shadow,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.15,
      shadowRadius: 16,
      elevation: 6,
    },
    iconContainer: {
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: colors.background,
      justifyContent: 'center',
      alignItems: 'center',
      marginBottom: 12,
    },
    title: { fontSize: 20, fontWeight: 'bold', color: colors.text, marginBottom: 12 },
    scroll: { width: '100%', flexGrow: 0, marginBottom: 16 },
    scrollContent: { paddingBottom: 4 },
    release: { paddingVertical: 12 },
    releaseDivider: { borderTopWidth: 1, borderTopColor: colors.border },
    releaseHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 6,
    },
    versionBadge: {
      backgroundColor: colors.primary + '1A',
      paddingHorizontal: 10,
      paddingVertical: 3,
      borderRadius: 10,
    },
    versionBadgeText: { color: colors.primary, fontSize: 12, fontWeight: '700' },
    date: { fontSize: 12, color: colors.textDim },
    releaseTitle: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 6 },
    bulletRow: { flexDirection: 'row', marginTop: 4 },
    bullet: { fontSize: 13, lineHeight: 19, color: colors.textDim, width: 14 },
    bulletText: { flex: 1, fontSize: 13, lineHeight: 19, color: colors.textDim },
    closeButton: { width: '100%' },
    linkButton: { paddingVertical: 10, paddingHorizontal: 16, marginTop: 2 },
    linkText: { fontSize: 14, fontWeight: '600', color: colors.primary },
  });
