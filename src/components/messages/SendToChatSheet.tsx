import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal, View, Text, TextInput, TouchableOpacity, FlatList, Pressable, StyleSheet, ActivityIndicator, Alert,
} from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { useAppTheme, ThemeColors } from '../../theme/ThemeContext';
import { useConversations } from '../../hooks/useConversations';
import { useFriends } from '../../hooks/useFriends';
import { KeyboardSafeView } from '../common/KeyboardSafeView';
import { RowAvatar } from '../common/RowAvatar';
import {
  CANT_SHARE_THAT, CardToSend, MAX_MESSAGE_LENGTH, MESSAGING_NOT_ALLOWED, MessageService, chatDisplayName,
} from '../../services/MessageService';
import { posthog } from '../../config/posthog';

/**
 * "Send in a chat": shares an item or a list into one of the user's chats,
 * or to a friend they haven't messaged yet, with an optional note.
 *
 * If the chosen chat includes the list's owner, it says what they will see:
 * the card never carries claims, so the owner learns nothing about who is
 * getting what, but the sender should still know before sending.
 */
interface SendToChatSheetProps {
  visible: boolean;
  userId: string | undefined;
  card: CardToSend | null;
  /** The list's owner, to warn before sending them something. */
  ownerId: string;
  ownerName?: string | null;
  onClose: () => void;
}

/** A place the card can go: an existing chat, or a friend with no chat yet. */
type Target =
  | { key: string; kind: 'chat'; id: string; label: string; icon: string | null; photoURL: string | null; memberIds: string[] }
  | { key: string; kind: 'friend'; id: string; label: string; icon: null; photoURL: string | null; memberIds: string[] };

/** Sheet for sending an item or list to a chat. */
export const SendToChatSheet = ({ visible, userId, card, ownerId, ownerName, onClose }: SendToChatSheetProps) => {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const { conversations, loading } = useConversations(visible ? userId : undefined);
  const { accepted } = useFriends(visible ? userId : undefined);
  const [picked, setPicked] = useState<Target | null>(null);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!visible) { setPicked(null); setNote(''); setSending(false); }
  }, [visible]);

  const targets = useMemo<Target[]>(() => {
    const chats: Target[] = conversations.map((c) => ({
      key: `chat-${c.id}`,
      kind: 'chat',
      id: c.id,
      label: chatDisplayName(c),
      icon: c.kind === 'list' ? 'gift' : c.kind === 'gift' ? 'hand-holding-heart' : c.kind === 'exchange' ? 'user-secret' : c.kind === 'group' ? 'users' : null,
      photoURL: c.kind === 'group' || c.kind === 'list' || c.kind === 'gift' || c.kind === 'exchange' ? null : c.participants[0]?.photoURL ?? null,
      memberIds: c.participants.map((p) => p.id),
    }));
    const directWith = new Set(
      conversations.filter((c) => (c.kind ?? 'direct') === 'direct').map((c) => c.participants[0]?.id)
    );
    const friends: Target[] = accepted
      .map((f) => ({ id: f.userId === userId ? f.friendId : f.userId, profile: f.profile }))
      .filter((f) => !directWith.has(f.id))
      .map((f) => ({
        key: `friend-${f.id}`,
        kind: 'friend' as const,
        id: f.id,
        label: f.profile?.givenName || f.profile?.displayName || 'Friend',
        icon: null,
        photoURL: f.profile?.photoURL ?? null,
        memberIds: [f.id],
      }));
    return [...chats, ...friends];
  }, [conversations, accepted, userId]);

  const ownerIncluded = !!picked && userId !== ownerId && picked.memberIds.includes(ownerId);
  const who = ownerName || 'The list’s owner';

  const handleSend = async () => {
    if (!picked || !card || !userId) return;
    setSending(true);
    try {
      const conversationId = picked.kind === 'chat'
        ? picked.id
        : await MessageService.getOrCreateConversation(userId, picked.id);
      await MessageService.sendMessage(conversationId, userId, note.slice(0, MAX_MESSAGE_LENGTH), card);
      posthog?.capture('chat_card_sent', { kind: card.kind, to: picked.kind, has_note: !!note.trim() });
      onClose();
      Alert.alert('Sent', `Sent to ${picked.label}.`);
    } catch (error: any) {
      setSending(false);
      const reason = error?.message === CANT_SHARE_THAT || error?.message === MESSAGING_NOT_ALLOWED
        ? error.message
        : 'It couldn’t be sent. Please try again.';
      Alert.alert('Not Sent', reason);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardSafeView>
        <Pressable style={[styles.backdrop, { backgroundColor: colors.overlay }]} onPress={onClose} />
        <View style={styles.sheet} testID="send-to-chat">
          <Text style={styles.title}>Send in a chat</Text>
          {loading ? (
            <ActivityIndicator style={{ margin: 24 }} color={colors.primary} />
          ) : (
            <FlatList
              data={targets}
              keyExtractor={(t) => t.key}
              style={styles.scroll}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => {
                const on = picked?.key === item.key;
                return (
                  <TouchableOpacity
                    style={styles.row}
                    onPress={() => setPicked(on ? null : item)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={item.label}
                    testID={`target-${item.key}`}
                  >
                    {item.icon ? (
                      <View style={styles.avatar}>
                        <FontAwesome5 name={item.icon} size={14} color={colors.onPrimary} />
                      </View>
                    ) : (
                      <RowAvatar photoURL={item.photoURL} name={item.label} style={styles.avatar} textStyle={styles.avatarText} />
                    )}
                    <Text style={styles.label} numberOfLines={1}>{item.label}</Text>
                    <FontAwesome5 name={on ? 'check-circle' : 'circle'} solid={on} size={18} color={on ? colors.primary : colors.textDim} />
                  </TouchableOpacity>
                );
              }}
              ListEmptyComponent={<Text style={styles.empty}>Add friends to send things to them.</Text>}
            />
          )}
          {ownerIncluded && (
            <View style={styles.warning} testID="owner-warning">
              <FontAwesome5 name="eye" size={12} color={colors.textDim} />
              <Text style={styles.warningText}>
                {who} will see {card?.kind === 'list' ? 'the list' : 'this item'}, but never whether it’s reserved or by whom.
              </Text>
            </View>
          )}
          <TextInput
            style={styles.input}
            value={note}
            onChangeText={setNote}
            placeholder="Add a message (optional)"
            placeholderTextColor={colors.textDim}
            maxLength={MAX_MESSAGE_LENGTH}
            accessibilityLabel="Message"
          />
          <TouchableOpacity
            style={[styles.button, { backgroundColor: picked && !sending ? colors.primary : colors.border }]}
            onPress={handleSend}
            disabled={!picked || sending}
            accessibilityRole="button"
            accessibilityState={{ disabled: !picked || sending, busy: sending }}
            testID="send-card"
          >
            {sending
              ? <ActivityIndicator color={colors.onPrimary} />
              : <Text style={[styles.buttonText, { color: picked ? colors.onPrimary : colors.textDim }]}>
                  {picked ? `Send to ${picked.label}` : 'Pick a chat'}
                </Text>}
          </TouchableOpacity>
        </View>
      </KeyboardSafeView>
    </Modal>
  );
};

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  backdrop: { flex: 1 },
  sheet: {
    backgroundColor: colors.card, borderTopLeftRadius: 20, borderTopRightRadius: 20,
    padding: 20, paddingBottom: 28, maxHeight: '80%',
  },
  title: { fontSize: 18, fontWeight: '700', color: colors.text, marginBottom: 8 },
  scroll: { flexGrow: 0, maxHeight: 320 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border },
  avatar: {
    width: 36, height: 36, borderRadius: 18, backgroundColor: colors.primary,
    justifyContent: 'center', alignItems: 'center', marginRight: 12,
  },
  avatarText: { color: colors.onPrimary, fontWeight: 'bold', fontSize: 14 },
  label: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.text },
  empty: { color: colors.textDim, textAlign: 'center', marginVertical: 20 },
  warning: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 12 },
  warningText: { flex: 1, marginLeft: 8, fontSize: 13, lineHeight: 18, color: colors.textDim },
  input: {
    borderWidth: 1, borderColor: colors.border, borderRadius: 12, color: colors.text,
    backgroundColor: colors.background, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15, marginTop: 12,
  },
  button: { borderRadius: 12, paddingVertical: 14, alignItems: 'center', marginTop: 12 },
  buttonText: { fontSize: 16, fontWeight: '700' },
});
