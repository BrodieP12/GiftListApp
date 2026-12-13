import React, { useState } from 'react';
import { Alert, TouchableOpacity } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { useNotifications } from '../../hooks/useNotifications';
import { FeatureFlags, useFlag } from '../../hooks/useFlag';
import { CrashLogger } from '../../services/LoggingService';
import { useAppTheme } from '../../theme/ThemeContext';
import { MuteTarget } from '../../types/notifications';

interface MuteButtonProps {
  target: MuteTarget;
  id: string;
}

/** Header bell that mutes notifications for one list or chat. Hidden while notifications are off. */
export const MuteButton = ({ target, id }: MuteButtonProps) => {
  const { colors } = useAppTheme();
  const { preferences, setMuted } = useNotifications();
  const notificationsEnabled = useFlag(FeatureFlags.notifications);
  const [saving, setSaving] = useState(false);

  if (!notificationsEnabled) return null;

  const muted = (target === 'list' ? preferences.mutedListIds : preferences.mutedConversationIds)
    .includes(id);
  const noun = target === 'list' ? 'list' : 'chat';

  const toggle = async () => {
    setSaving(true);
    try {
      await setMuted(target, id, !muted);
    } catch (err) {
      CrashLogger.error(err, 'MuteButton.toggle');
      Alert.alert('Error', `Could not ${muted ? 'unmute' : 'mute'} this ${noun}.`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <TouchableOpacity
      onPress={toggle}
      disabled={saving}
      style={{ padding: 10, marginRight: 5 }}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={muted ? `Unmute this ${noun}` : `Mute this ${noun}`}
      accessibilityHint={`Turns notifications for this ${noun} ${muted ? 'back on' : 'off'}`}
      accessibilityState={{ selected: muted, busy: saving }}
    >
      <FontAwesome5
        name={muted ? 'bell-slash' : 'bell'}
        size={18}
        color={muted ? colors.textDim : colors.primary}
      />
    </TouchableOpacity>
  );
};
