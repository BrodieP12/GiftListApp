import React, { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, FlatList,
  StyleSheet, ActivityIndicator, Alert
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { FontAwesome5 } from '@expo/vector-icons';
import { StackScreenProps } from '@react-navigation/stack';
import { AppStackParamList } from '../navigation/AppNavigator';
import { useAuth } from '../hooks/useAuth';
import { useMessages } from '../hooks/useConversations';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import { Conversation, Message, MessageCard, UserProfile } from '../types/models';
import { posthog } from '../config/posthog';
import {
  CANT_SHARE_THAT, CardToSend, MAX_MESSAGE_LENGTH, MESSAGING_NOT_ALLOWED, MessageService, NOT_IN_CHAT, chatDisplayName,
} from '../services/MessageService';
import { ListService } from '../services/ListService';
import { UserService } from '../services/UserService';
import { CrashLogger } from '../services/LoggingService';
import { MuteButton } from '../components/common/MuteButton';
import { KeyboardSafeView } from '../components/common/KeyboardSafeView';
import { MessageCardView } from '../components/messages/MessageCardView';
import { ShareCardPicker } from '../components/messages/ShareCardPicker';
import { FeatureFlags, useFlag } from '../hooks/useFlag';

/**
 * ConversationScreen
 * ---------------------------------------------------------------------------
 * A chat thread: one-on-one with a friend, a named group, or a shared list's
 * givers' chat. Shows message history (oldest to newest), with the sender's
 * name on other people's messages in groups, and shared items and lists as
 * cards. A givers' chat opens with a banner saying the list's owner can't
 * see it (the database keeps them out; see migration 025).
 *
 * The composer stays above the keyboard via `KeyboardSafeView`, which works
 * with Android's edge-to-edge layout where `KeyboardAvoidingView` didn't.
 *
 * Navigation:
 * - Route: `AppStackParamList['Conversation']` — expects
 *   `{ conversationId: string }` in `route.params`. Reached from
 *   `ConversationsScreen` (tapping an existing thread) or from
 *   `FriendsScreen`'s message button via
 *   `goToConversation(navigation, conversationId)` (src/navigation/goToConversation.ts)
 *   through the nested MessagesTab navigator.
 * - Produces: no return params.
 *
 * Data/business rules:
 * - Messages and loading state come from `useMessages(conversationId)`
 *   (src/hooks/useConversations.ts), which subscribes to
 *   `MessageService.listenToMessages` for realtime updates via Supabase.
 * - Sending is blocked while a send is already in flight (`sending`) or the
 *   draft is empty/whitespace-only.
 * - There is no participant/authorization check in this screen itself —
 *   access to a conversation's messages is enforced server-side by Supabase
 *   RLS on the `messages`/`conversation_participants` tables.
 */
type Props = StackScreenProps<AppStackParamList, 'Conversation'>;

/** A person's first name for sender labels and the privacy banner. */
const firstName = (p?: UserProfile | null) => p?.givenName || p?.displayName || p?.email || null;

/** A single chat thread with a message composer. */
export const ConversationScreen = ({ route, navigation }: Props) => {
  const { conversationId } = route.params;
  const { user } = useAuth();
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const { messages, loading, sendMessage } = useMessages(conversationId);
  const chatCardsOn = useFlag(FeatureFlags.chatCards);
  const [chat, setChat] = useState<Conversation | null>(null);
  const [ownerName, setOwnerName] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const listRef = useRef<FlatList>(null);

  // The chat's details: its name, kind and the other people in it. Reloaded
  // on focus so a rename or new members show after the info screen.
  useFocusEffect(
    useCallback(() => {
      if (!user?.uid) return;
      let live = true;
      MessageService.getConversation(conversationId, user.uid)
        .then((c) => { if (live) setChat(c); })
        .catch((err) => CrashLogger.error(err, 'ConversationScreen.chat'));
      return () => { live = false; };
    }, [conversationId, user?.uid])
  );

  // A givers' chat names the list's owner in its privacy banner.
  useEffect(() => {
    if (chat?.kind !== 'list' || !chat.listOwnerId) { setOwnerName(null); return; }
    let live = true;
    UserService.getUserProfiles([chat.listOwnerId])
      .then(([owner]) => { if (live) setOwnerName(firstName(owner)); })
      .catch(() => { /* the banner falls back to "The list's owner" */ });
    return () => { live = false; };
  }, [chat?.kind, chat?.listOwnerId]);

  const isShared = chat?.kind === 'group' || chat?.kind === 'list' || chat?.kind === 'gift' || chat?.kind === 'exchange';

  useLayoutEffect(() => {
    navigation.setOptions({
      title: chat ? chatDisplayName(chat) : 'Chat',
      headerRight: () => (
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <MuteButton target="conversation" id={conversationId} />
          {isShared && (
            <TouchableOpacity
              onPress={() => navigation.navigate('ChatInfo', { conversationId })}
              style={{ marginRight: 15 }}
              accessibilityRole="button"
              accessibilityLabel="Chat details"
              testID="chat-info"
            >
              <FontAwesome5 name="info-circle" size={18} color={colors.primary} />
            </TouchableOpacity>
          )}
        </View>
      ),
    });
  }, [navigation, conversationId, chat, isShared, colors.primary]);

  // Auto-scroll to the newest message whenever the message count changes
  // (initial load or a new message arriving via the realtime subscription),
  // so the user is always looking at the latest part of the conversation.
  useEffect(() => {
    if (messages.length > 0) {
      listRef.current?.scrollToEnd({ animated: true });
    }
  }, [messages.length]);

  const names = useMemo(() => {
    const byId: Record<string, string> = {};
    for (const p of chat?.participants ?? []) byId[p.id] = firstName(p) || 'Someone';
    return byId;
  }, [chat?.participants]);

  /** Why a send was refused, in words that fit this kind of chat. */
  const refusalText = (error: any) => {
    if (error?.message === CANT_SHARE_THAT) return CANT_SHARE_THAT;
    if (error?.message === MESSAGING_NOT_ALLOWED) return isShared ? NOT_IN_CHAT : MESSAGING_NOT_ALLOWED;
    return 'Your message could not be sent. Please try again.';
  };

  /**
   * Sends the current draft (and a card, if one was picked) via
   * `useMessages().sendMessage` -> `MessageService.sendMessage`.
   *
   * The draft is cleared optimistically before the network call resolves so
   * the input feels responsive; if the send fails the text is put back and
   * the reason is shown (e.g. you are no longer friends).
   */
  const send = async (card?: CardToSend) => {
    if ((!draft.trim() && !card) || !user?.uid) return;
    setSending(true);
    const text = draft.trim();
    setDraft('');
    try {
      await sendMessage(user.uid, text, card);
      posthog?.capture('message_sent', { chat_kind: chat?.kind ?? 'direct', card: card?.kind ?? null });
    } catch (error: any) {
      setDraft((current) => current || text);
      Alert.alert('Message Not Sent', refusalText(error));
    } finally {
      setSending(false);
    }
  };

  /** Opens a card's list, for people who can see it. */
  const openCard = async (card: MessageCard) => {
    posthog?.capture('chat_card_opened', { kind: card.kind });
    const list = await ListService.getList(card.listId).catch(() => null);
    if (!list) {
      Alert.alert(
        'Not on this list',
        `Only people the list is shared with can open it.${card.ownerName ? ` Ask ${card.ownerName} for the code.` : ''}`
      );
      return;
    }
    navigation.navigate('ListsTab' as any, { screen: 'ListDetail', params: { listId: list.id, ownerId: list.ownerId, shareCode: list.shareCode } } as any);
  };

  /** Renders one chat bubble, right-aligned for the user's own messages. */
  const renderMessage = ({ item }: { item: Message }) => {
    const isMe = item.senderId === user?.uid;
    const showText = !!item.content && !(item.card && item.contentIsFallback);
    return (
      <View style={[styles.bubble, isMe ? styles.bubbleMe : styles.bubbleThem]}>
        {isShared && !isMe && (
          <Text style={[styles.sender, { color: colors.primary }]}>{names[item.senderId] || 'Someone'}</Text>
        )}
        {item.card && <MessageCardView card={item.card} mine={isMe} onPress={openCard} />}
        {showText && (
          <Text style={[styles.bubbleText, { color: isMe ? colors.onPrimary : colors.text }, item.card && { marginTop: 6 }]}>
            {item.content}
          </Text>
        )}
        <Text style={[styles.bubbleTime, { color: isMe ? colors.onPrimaryDim : colors.textDim }]}>
          {item.createdAt ? new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
        </Text>
      </View>
    );
  };

  const privacyBanner = chat?.kind === 'list' ? (
    <View style={[styles.banner, { backgroundColor: colors.card, borderColor: colors.border }]} testID="givers-privacy">
      <FontAwesome5 name="lock" size={13} color={colors.textDim} />
      <Text style={[styles.bannerText, { color: colors.textDim }]}>
        {ownerName ? `${ownerName} can’t see this chat.` : 'The list’s owner can’t see this chat.'} It’s only for the people giving.
      </Text>
    </View>
  ) : chat?.kind === 'exchange' ? (
    <View style={[styles.banner, { backgroundColor: colors.card, borderColor: colors.border }]} testID="exchange-secret">
      <FontAwesome5 name="user-secret" size={13} color={colors.textDim} />
      <Text style={[styles.bannerText, { color: colors.textDim }]}>
        Everyone in the exchange is here. Keep who you drew a secret!
      </Text>
    </View>
  ) : chat?.kind === 'gift' ? (
    <View style={[styles.banner, { backgroundColor: colors.card, borderColor: colors.border }]} testID="gift-privacy">
      <FontAwesome5 name="lock" size={13} color={colors.textDim} />
      <Text style={[styles.bannerText, { color: colors.textDim }]}>
        The list’s owner can’t see this chat. It’s for the people chipping in.
      </Text>
    </View>
  ) : null;

  const canSend = !!draft.trim() && !sending;

  return (
    <KeyboardSafeView style={{ backgroundColor: colors.background }}>
      {loading ? (
        <ActivityIndicator style={{ flex: 1 }} color={colors.primary} />
      ) : (
        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={m => m.id}
          renderItem={renderMessage}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
          ListHeaderComponent={privacyBanner}
          ListEmptyComponent={
            <Text style={[styles.empty, { color: colors.textDim }]}>
              {chat?.kind === 'list' || chat?.kind === 'gift' ? 'Plan gifts together here.' : 'No messages yet. Say hello!'}
            </Text>
          }
        />
      )}

      <View style={[styles.inputRow, { backgroundColor: colors.card, borderTopColor: colors.border }]}>
        {chatCardsOn && (
          <TouchableOpacity
            style={styles.attachBtn}
            onPress={() => setPickerOpen(true)}
            disabled={sending}
            accessibilityRole="button"
            accessibilityLabel="Share an item or list"
            testID="chat-attach"
          >
            <FontAwesome5 name="plus" size={16} color={colors.primary} />
          </TouchableOpacity>
        )}
        <TextInput
          style={[styles.input, { color: colors.text, backgroundColor: colors.background, borderColor: colors.border }]}
          placeholder="Message..."
          placeholderTextColor={colors.textDim}
          value={draft}
          onChangeText={setDraft}
          multiline
          maxLength={MAX_MESSAGE_LENGTH}
        />
        <TouchableOpacity
          style={[styles.sendBtn, { backgroundColor: draft.trim() ? colors.primary : colors.border }]}
          onPress={() => send()}
          disabled={!canSend}
          accessibilityRole="button"
          accessibilityLabel="Send message"
          accessibilityState={{ disabled: !canSend, busy: sending }}
        >
          {sending
            ? <ActivityIndicator size="small" color={colors.onPrimary} />
            : <FontAwesome5 name="paper-plane" size={16} color={colors.onPrimary} />
          }
        </TouchableOpacity>
      </View>

      {chatCardsOn && (
        <ShareCardPicker
          visible={pickerOpen}
          userId={user?.uid}
          onClose={() => setPickerOpen(false)}
          onPick={(card) => { setPickerOpen(false); void send(card); }}
        />
      )}
    </KeyboardSafeView>
  );
};

/** Styles for this screen, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  container: { flex: 1 },
  list: { padding: 16, paddingBottom: 8 },
  bubble: {
    maxWidth: '78%', padding: 10, borderRadius: 16, marginBottom: 8,
  },
  bubbleMe: {
    alignSelf: 'flex-end', backgroundColor: colors.primary,
    borderBottomRightRadius: 4,
  },
  bubbleThem: {
    alignSelf: 'flex-start', backgroundColor: colors.card,
    borderBottomLeftRadius: 4,
  },
  bubbleText: { fontSize: 15, lineHeight: 21 },
  bubbleTime: { fontSize: 11, marginTop: 4, textAlign: 'right' },
  empty: { textAlign: 'center', marginTop: 60, fontSize: 15 },
  inputRow: {
    flexDirection: 'row', alignItems: 'flex-end',
    padding: 10, borderTopWidth: 1,
  },
  attachBtn: { width: 36, height: 40, justifyContent: 'center', alignItems: 'center', marginRight: 4 },
  sender: { fontSize: 12, fontWeight: '700', marginBottom: 3 },
  banner: {
    flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12,
    paddingHorizontal: 12, paddingVertical: 10, marginBottom: 12,
  },
  bannerText: { flex: 1, marginLeft: 8, fontSize: 13, lineHeight: 18 },
  input: {
    flex: 1, borderWidth: 1, borderRadius: 20, paddingHorizontal: 14,
    paddingVertical: 8, fontSize: 15, maxHeight: 100, marginRight: 8,
  },
  sendBtn: {
    width: 40, height: 40, borderRadius: 20,
    justifyContent: 'center', alignItems: 'center',
  },
});
