/**
 * OtaUpdateStatus.tsx
 *
 * A quiet status line for over-the-air (EAS Update) downloads, shown under
 * the version number on the Profile screen. While an update downloads, a
 * small ring fills as it goes; once it's downloaded, the line says it will
 * apply next time the app opens. Renders nothing otherwise.
 *
 * expo-updates only reports download progress for downloads the app starts
 * itself (`OtaUpdateService`), which from 1.1.0 includes the one at launch.
 * Until the first progress arrives (and for the whole download on builds
 * that still check natively at launch), the ring spins instead.
 */
import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { useUpdates } from 'expo-updates';
import { ProgressRing } from './ProgressRing';
import { FadeIn } from './Motion';
import { useAppTheme } from '../../theme/ThemeContext';

export const OtaUpdateStatus = () => {
  const { isDownloading, downloadProgress, isUpdatePending } = useUpdates();
  const { colors } = useAppTheme();

  if (isDownloading) {
    // 0 means "nothing reported yet".
    const progress = downloadProgress ? downloadProgress : undefined;
    return (
      <FadeIn key="downloading" style={styles.row} testID="ota-downloading">
        <ProgressRing
          progress={progress}
          color={colors.textDim}
          trackColor={colors.border}
          testID="ota-progress-ring"
        />
        <Text style={[styles.text, { color: colors.textDim }]}>Downloading update</Text>
      </FadeIn>
    );
  }

  if (isUpdatePending) {
    return (
      <FadeIn key="ready" style={styles.row} testID="ota-ready">
        <FontAwesome5 name="check-circle" size={12} color={colors.textDim} />
        <Text style={[styles.text, { color: colors.textDim }]}>
          Update ready • Applies next time you open GiftList
        </Text>
      </FadeIn>
    );
  }

  return null;
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingHorizontal: 8,
    gap: 6,
  },
  text: { fontSize: 12 },
});
