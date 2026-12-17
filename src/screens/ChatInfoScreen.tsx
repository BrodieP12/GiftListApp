import React, { useCallback, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, Alert,
} from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { StackScreenProps } from '@react-navigation/stack';
import { useFocusEffect } from '@react-navigation/native';
import { AppStackParamList } from '../navigation/AppNavigator';
import { useAuth } from '../hooks/useAuth';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import { RowAvatar } from '../components/common/RowAvatar';
import { KeyboardSafeScrollView } from '../components/common/KeyboardSafeView';
import { MAX_CHAT_TITLE_LENGTH, MessageService, chatDisplayName } from '../services/MessageService';
import { CrashLogger } from '../services/LoggingService';
import { Conversation, UserProfile } from '../types/models';
import { posthog } from '../config/posthog';

/**
 * ChatInfoScreen
 * ---------------------------------------------------------------------------
 * Details of a group or givers' chat: its name (anyone in a group can rename
 * it), who's in it, adding friends (groups only) and leaving.
 *
 * A givers' chat can't be renamed or added to: its members are exactly the
 * people the list is shared with, minus anyone who hasn't opened it yet. The
 * screen repeats that the list's owner can't see it.
 */
type Props = StackScreenProps<AppStackParamList, 'ChatInfo'>;

const nameOf = (p?: UserProfile) =>
  `${p?.givenName ?? ''} ${p?.familyName ?? ''}`.trim() || p?.displayName || p?.email || 'Someone';

/** The info screen for a group or givers' chat. */
export const ChatInfoScreen = ({ route, navigation }: Props) => {
  const { conversationId } = route.params;
  const { user } = useAuth();
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const [chat, setChat] = useState<Conversation | null>(null);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);

  // Reload whenever the screen comes back into view, e.g. after adding people.
  useFocusEffect(
    useCallback(() => {
      if (!user?.uid) return;
      let live = true;
      MessageService.getConversation(conversationId, user.uid)
        .then((c) => {
          if (!live) return;
          setChat(c);
          setTitle(c?.title ?? '');
        })
        .catch((err) => CrashLogger.error(err, 'ChatInfoScreen.load'))
        .finally(() => live && setLoading(false));
      return () => { live = false; };
    }, [conversationId, user?.uid])
  );

  if (loading) {
    return <ActivityIndicator style={{ flex: 1, backgroundColor: colors.background }} color={colors.primary} />;
  }
  if (!chat) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <Text style={styles.dim}>You’re no longer in this chat.</Text>
      </View>
    );
  }

  const isGroup = chat.kind === 'group';
  const renamed = title.trim() && title.trim() !== (chat.title ?? '');

  const handleRename = async () => {
    if (!renamed) return;
    setBusy(true);
    try {
      await MessageService.renameChat(conversationId, title);
      setChat({ ...chat, title: title.trim() });
      navigation.setOptions({ title: title.trim() });
      posthog?.capture('group_chat_renamed');
    } catch (error: any) {
      Alert.alert('Couldn’t rename it', error?.message || 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleLeave = () => {
    Alert.alert(
      isGroup ? 'Leave this group?' : chat.kind === 'gift' || chat.kind === 'exchange' ? 'Leave this chat?' : 'Leave the givers’ chat?',
      isGroup
        ? 'You’ll stop getting its messages. Someone in it can add you back.'
        : chat.kind === 'gift'
          ? 'You’ll stop getting its messages. Your pledge stays.'
          : chat.kind === 'exchange'
          ? 'You’ll stop getting its messages. You stay in the exchange.'
          : 'You’ll stop getting its messages. You can open it again from the list.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Leave',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              await MessageService.leaveChat(conversationId);
              posthog?.capture('chat_left', { kind: chat.kind ?? 'direct' });
              navigation.popToTop();
            } catch (error: any) {
              setBusy(false);
              Alert.alert('Couldn’t leave', error?.message || 'Please try again.');
            }
          },
        },
      ]
    );
  };

  return (
    <KeyboardSafeScrollView
      containerStyle={{ backgroundColor: colors.background }}
      contentContainerStyle={styles.content}
    >
      {isGroup ? (
        <View style={styles.card}>
          <Text style={styles.label}>Group name</Text>
          <View style={styles.renameRow}>
            <TextInput
              style={styles.input}
              value={title}
              onChangeText={setTitle}
              maxLength={MAX_CHAT_TITLE_LENGTH}
              accessibilityLabel="Group name"
              testID="rename-input"
            />
            {!!renamed && (
              <TouchableOpacity
                style={[styles.smallButton, { backgroundColor: colors.primary }]}
                onPress={handleRename}
                disabled={busy}
                accessibilityRole="button"
                testID="rename-save"
              >
                <Text style={{ color: colors.onPrimary, fontWeight: '700' }}>Save</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      ) : (
        <View style={styles.card}>
          <Text style={styles.title}>{chatDisplayName(chat)}</Text>
          <View style={styles.privacy}>
            <FontAwesome5 name="lock" size={13} color={colors.textDim} />
            <Text style={styles.privacyText}>
              {chat.kind === 'exchange'
                ? 'Everyone in the gift exchange is in this chat. Who drew whom stays secret.'
                : chat.kind === 'gift'
                ? 'The list’s owner can’t see this chat or who’s in it. It’s for the people chipping in.'
                : 'The list’s owner can’t see this chat or who’s in it. It’s only for the people giving.'}
            </Text>
          </View>
        </View>
      )}

      <Text style={styles.section}>{chat.participants.length + 1} people</Text>
      <View style={styles.card}>
        <View style={styles.row}>
          <RowAvatar photoURL={user?.photoURL ?? null} name={user?.displayName || 'You'} style={styles.avatar} textStyle={styles.avatarText} />
          <Text style={styles.name}>You</Text>
        </View>
        {chat.participants.map((p) => (
          <View key={p.id} style={styles.row}>
            <RowAvatar photoURL={p.photoURL} name={nameOf(p)} style={styles.avatar} textStyle={styles.avatarText} />
            <Text style={styles.name}>{nameOf(p)}</Text>
          </View>
        ))}
        {isGroup && (
          <TouchableOpacity
            style={styles.row}
            onPress={() => navigation.navigate('NewGroupChat', {
              conversationId,
              memberIds: [user?.uid ?? '', ...chat.participants.map((p) => p.id)],
            })}
            accessibilityRole="button"
            testID="add-people"
          >
            <View style={[styles.avatar, { backgroundColor: colors.background }]}>
              <FontAwesome5 name="user-plus" size={14} color={colors.primary} />
            </View>
            <Text style={[styles.name, { color: colors.primary }]}>Add friends</Text>
          </TouchableOpacity>
        )}
      </View>

      <TouchableOpacity
        style={[styles.card, styles.leave]}
        onPress={handleLeave}
        disabled={busy}
        accessibilityRole="button"
        testID="leave-chat"
      >
        <FontAwesome5 name="sign-out-alt" size={14} color={colors.danger} />
        <Text style={[styles.name, { color: colors.danger, marginLeft: 10 }]}>
          {isGroup ? 'Leave group' : chat.kind === 'gift' || chat.kind === 'exchange' ? 'Leave this chat' : 'Leave givers’ chat'}
        </Text>
      </TouchableOpacity>
    </KeyboardSafeScrollView>
  );
};

/** Styles for this screen, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  content: { padding: 16, paddingBottom: 40 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  dim: { color: colors.textDim, fontSize: 15 },
  card: { backgroundColor: colors.card, borderRadius: 14, padding: 14, marginBottom: 16 },
  label: { fontSize: 13, fontWeight: '600', color: colors.textDim, marginBottom: 6 },
  title: { fontSize: 17, fontWeight: '700', color: colors.text },
  renameRow: { flexDirection: 'row', alignItems: 'center' },
  input: {
    flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: 10, color: colors.text,
    backgroundColor: colors.background, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15,
  },
  smallButton: { marginLeft: 8, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
  privacy: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 8 },
  privacyText: { flex: 1, marginLeft: 8, color: colors.textDim, fontSize: 13, lineHeight: 18 },
  section: { fontSize: 13, fontWeight: '600', color: colors.textDim, marginBottom: 8, marginLeft: 4 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
  avatar: {
    width: 36, height: 36, borderRadius: 18, backgroundColor: colors.primary,
    justifyContent: 'center', alignItems: 'center', marginRight: 12,
  },
  avatarText: { color: colors.onPrimary, fontWeight: 'bold', fontSize: 14 },
  name: { fontSize: 15, fontWeight: '600', color: colors.text },
  leave: { flexDirection: 'row', alignItems: 'center' },
});
