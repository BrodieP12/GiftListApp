import React, { useLayoutEffect, useMemo } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { useAuth } from '../hooks/useAuth';
import { useConversations } from '../hooks/useConversations';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import { ThemePattern } from '../theme/decor/ThemePattern';
import { Conversation } from '../types/models';
import { StackNavigationProp } from '@react-navigation/stack';
import { AppStackParamList } from '../navigation/AppNavigator';
import { RowAvatar } from '../components/common/RowAvatar';
import { posthog } from '../config/posthog';
import { chatDisplayName } from '../services/MessageService';
import { FeatureFlags, useFlag } from '../hooks/useFlag';

/**
 * ConversationsScreen
 * ---------------------------------------------------------------------------
 * The inbox / thread list for direct messages: shows every conversation the
 * current user participates in, each row previewing the other participant's
 * name and the most recent message.
 *
 * Navigation:
 * - Route: no params required (`AppStackParamList['Conversations']` is
 *   `undefined`). This is the landing screen of the Messages tab.
 * - Tapping a row navigates to `Conversation` with
 *   `{ conversationId: item.id }`.
 * - New conversations are not started from this screen — a user starts one
 *   by tapping the message icon on a friend in `FriendsScreen`, which calls
 *   `useConversations().openConversation` (get-or-create) and then navigates
 *   here/into the thread directly.
 *
 * Data:
 * - Backed by `useConversations(user?.uid)`, which subscribes to
 *   `MessageService.listenToConversations` for realtime updates (new
 *   messages, new participants) via Supabase.
 * - A 1:1 row shows the friend; a group row shows its name with a group
 *   icon, and a givers' chat shows "<list> · givers" with a gift icon. In
 *   those two, the preview says who sent the last message.
 * - With the `group-chats` flag on, the header's "+" starts a group chat.
 */
type NavProp = StackNavigationProp<AppStackParamList>;

/** The inbox: one row per conversation with its latest message. */
export const ConversationsScreen = ({ navigation }: { navigation: NavProp }) => {
  const { user } = useAuth();
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const { conversations, loading } = useConversations(user?.uid);
  const groupChatsOn = useFlag(FeatureFlags.groupChats);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: groupChatsOn
        ? () => (
          <TouchableOpacity
            onPress={() => navigation.navigate('NewGroupChat')}
            style={{ marginRight: 15 }}
            accessibilityRole="button"
            accessibilityLabel="New group chat"
            testID="new-group"
          >
            <FontAwesome5 name="users" size={18} color={colors.primary} />
          </TouchableOpacity>
        )
        : undefined,
    });
  }, [navigation, groupChatsOn, colors.primary]);

  // Every other person's first name, for "Name: message" previews in groups.
  const firstNames = useMemo(() => {
    const byId: Record<string, string> = {};
    for (const c of conversations) {
      for (const p of c.participants) byId[p.id] = p.givenName || p.displayName || 'Someone';
    }
    return byId;
  }, [conversations]);

  // Renders one inbox row. Falls back to email, then "Unknown", if the other
  // participant has no display name set on their profile.
  const renderItem = ({ item }: { item: Conversation }) => {
    const shared = item.kind === 'group' || item.kind === 'list' || item.kind === 'gift' || item.kind === 'exchange';
    const other = item.participants[0];
    const name = shared ? chatDisplayName(item) : other?.displayName || other?.email || 'Unknown';
    const last = item.lastMessage;
    const lastText = last?.content || null;
    const sender = last && shared
      ? last.senderId === user?.uid ? 'You' : firstNames[last.senderId] || 'Someone'
      : null;
    const lastMsg = lastText ? (sender ? `${sender}: ${lastText}` : lastText) : 'No messages yet';

    return (
      <TouchableOpacity
        style={styles.row}
        onPress={() => {
          posthog?.capture('conversation_opened', { source: 'inbox' });
          navigation.navigate('Conversation', { conversationId: item.id });
        }}
      >
        {shared ? (
          <View style={styles.avatar}>
            <FontAwesome5 name={item.kind === 'list' ? 'gift' : item.kind === 'gift' ? 'hand-holding-heart' : item.kind === 'exchange' ? 'user-secret' : 'users'} size={18} color={colors.onPrimary} />
          </View>
        ) : (
          <RowAvatar photoURL={other?.photoURL} name={name} style={styles.avatar} textStyle={styles.avatarText} />
        )}
        <View style={styles.rowInfo}>
          <Text style={styles.rowName} numberOfLines={1}>{name}</Text>
          <Text style={[styles.rowSub, { color: colors.textDim }]} numberOfLines={1}>{lastMsg}</Text>
        </View>
        <FontAwesome5 name="chevron-right" size={14} color={colors.textDim} />
      </TouchableOpacity>
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ThemePattern />
      {loading ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />
      ) : (
        <FlatList
          data={conversations}
          keyExtractor={c => c.id}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            <View style={styles.empty}>
              <FontAwesome5 name="comment-slash" size={40} color={colors.textDim} />
              <Text style={[styles.emptyText, { color: colors.textDim }]}>No conversations yet.</Text>
              <Text style={[styles.emptyHint, { color: colors.textDim }]}>
                {groupChatsOn
                  ? 'Go to Friends and tap the message icon, or tap the group icon above to start a group.'
                  : 'Go to Friends and tap the message icon.'}
              </Text>
            </View>
          }
        />
      )}
    </View>
  );
};

/** Styles for this screen, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  container: { flex: 1 },
  list: { padding: 16, paddingBottom: 80 },
  row: {
    flexDirection: 'row', alignItems: 'center', paddingVertical: 14,
    borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  avatar: {
    width: 46, height: 46, borderRadius: 23,
    backgroundColor: colors.primary, justifyContent: 'center', alignItems: 'center',
    marginRight: 12,
  },
  avatarText: { color: colors.onPrimary, fontWeight: 'bold', fontSize: 18 },
  rowInfo: { flex: 1 },
  rowName: { fontSize: 16, fontWeight: '600', color: colors.text },
  rowSub: { fontSize: 13, marginTop: 2 },
  empty: { marginTop: 80, alignItems: 'center', gap: 12 },
  emptyText: { fontSize: 17, fontWeight: '600', marginTop: 8 },
  emptyHint: { fontSize: 14, textAlign: 'center' },
});
