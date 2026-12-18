import React, { useMemo, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, FlatList, StyleSheet, ActivityIndicator, Alert,
} from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { StackScreenProps } from '@react-navigation/stack';
import { AppStackParamList } from '../navigation/AppNavigator';
import { useAuth } from '../hooks/useAuth';
import { useFriends } from '../hooks/useFriends';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import { RowAvatar } from '../components/common/RowAvatar';
import { KeyboardSafeView } from '../components/common/KeyboardSafeView';
import { MAX_CHAT_MEMBERS, MAX_CHAT_TITLE_LENGTH, MessageService } from '../services/MessageService';
import { UserProfile } from '../types/models';
import { posthog } from '../config/posthog';

/**
 * NewGroupChatScreen
 * ---------------------------------------------------------------------------
 * Starts a named group chat with some of your friends, or, given a
 * `conversationId`, adds more friends to a group you're already in.
 *
 * Only friends are listed because only friends can be added (the database
 * checks too: `create_group_chat` / `add_chat_members`, migration 025).
 * `memberIds` hides the people already in the group.
 */
type Props = StackScreenProps<AppStackParamList, 'NewGroupChat'>;

/** A friend's name as shown in the picker. */
const nameOf = (p?: UserProfile) =>
  `${p?.givenName ?? ''} ${p?.familyName ?? ''}`.trim() || p?.displayName || p?.email || 'Friend';

/** Pick friends (and a name) for a new group, or add friends to one. */
export const NewGroupChatScreen = ({ route, navigation }: Props) => {
  const conversationId = route.params?.conversationId;
  const alreadyIn = useMemo(() => new Set(route.params?.memberIds ?? []), [route.params?.memberIds]);
  const adding = !!conversationId;
  const { user } = useAuth();
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const { accepted, loading } = useFriends(user?.uid);
  const [title, setTitle] = useState('');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const friends = useMemo(() => {
    const query = search.trim().toLowerCase();
    return accepted
      .map((f) => ({ id: f.userId === user?.uid ? f.friendId : f.userId, profile: f.profile }))
      .filter((f) => !alreadyIn.has(f.id))
      .filter((f) => !query || nameOf(f.profile).toLowerCase().includes(query)
        || (f.profile?.displayName ?? '').toLowerCase().includes(query))
      .sort((a, b) => nameOf(a.profile).localeCompare(nameOf(b.profile)));
  }, [accepted, alreadyIn, search, user?.uid]);

  const room = MAX_CHAT_MEMBERS - Math.max(alreadyIn.size, 1) - picked.length;
  const toggle = (id: string) =>
    setPicked((current) => {
      if (current.includes(id)) return current.filter((x) => x !== id);
      return room > 0 ? [...current, id] : current;
    });

  const canSave = picked.length > 0 && (adding || title.trim().length > 0) && !saving;

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      if (adding && conversationId) {
        await MessageService.addChatMembers(conversationId, picked);
        posthog?.capture('group_chat_members_added', { count: picked.length });
        navigation.goBack();
      } else {
        const id = await MessageService.createGroupChat(title, picked);
        posthog?.capture('group_chat_created', { members: picked.length + 1 });
        navigation.replace('Conversation', { conversationId: id });
      }
    } catch (error: any) {
      Alert.alert(adding ? 'Couldn’t add them' : 'Couldn’t start the group', error?.message || 'Please try again.');
      setSaving(false);
    }
  };

  return (
    <KeyboardSafeView style={{ backgroundColor: colors.background }}>
      {!adding && (
        <View style={styles.field}>
          <Text style={styles.label}>Group name</Text>
          <TextInput
            style={styles.input}
            value={title}
            onChangeText={setTitle}
            placeholder="e.g. Mum’s 60th"
            placeholderTextColor={colors.textDim}
            maxLength={MAX_CHAT_TITLE_LENGTH}
            accessibilityLabel="Group name"
            testID="group-name"
          />
        </View>
      )}
      <View style={styles.field}>
        <TextInput
          style={styles.input}
          value={search}
          onChangeText={setSearch}
          placeholder="Search friends"
          placeholderTextColor={colors.textDim}
          accessibilityLabel="Search friends"
        />
      </View>
      {loading ? (
        <ActivityIndicator style={{ marginTop: 32 }} color={colors.primary} />
      ) : (
        <FlatList
          data={friends}
          keyExtractor={(f) => f.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.list}
          renderItem={({ item }) => {
            const on = picked.includes(item.id);
            const name = nameOf(item.profile);
            return (
              <TouchableOpacity
                style={styles.row}
                onPress={() => toggle(item.id)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={name}
                testID={`pick-${item.id}`}
              >
                <RowAvatar photoURL={item.profile?.photoURL} name={name} style={styles.avatar} textStyle={styles.avatarText} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{name}</Text>
                  {!!item.profile?.displayName && <Text style={styles.handle}>@{item.profile.displayName}</Text>}
                </View>
                <FontAwesome5
                  name={on ? 'check-circle' : 'circle'}
                  solid={on}
                  size={20}
                  color={on ? colors.primary : colors.textDim}
                />
              </TouchableOpacity>
            );
          }}
          ListEmptyComponent={
            <Text style={styles.empty}>
              {accepted.length === 0
                ? 'Add some friends first: only friends can be added to a group.'
                : search.trim() ? 'No friends match that.' : 'All your friends are already here.'}
            </Text>
          }
        />
      )}
      <View style={styles.footer}>
        <TouchableOpacity
          style={[styles.button, { backgroundColor: canSave ? colors.primary : colors.border }]}
          onPress={handleSave}
          disabled={!canSave}
          accessibilityRole="button"
          accessibilityState={{ disabled: !canSave, busy: saving }}
          testID="group-save"
        >
          {saving ? (
            <ActivityIndicator color={colors.onPrimary} />
          ) : (
            <Text style={[styles.buttonText, { color: canSave ? colors.onPrimary : colors.textDim }]}>
              {adding
                ? picked.length ? `Add ${picked.length}` : 'Add people'
                : picked.length ? `Start group with ${picked.length}` : 'Pick some friends'}
            </Text>
          )}
        </TouchableOpacity>
      </View>
    </KeyboardSafeView>
  );
};

/** Styles for this screen, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  field: { paddingHorizontal: 16, paddingTop: 12 },
  label: { fontSize: 13, fontWeight: '600', color: colors.textDim, marginBottom: 6 },
  input: {
    borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.card,
    color: colors.text, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15,
  },
  list: { padding: 16, paddingBottom: 24 },
  row: {
    flexDirection: 'row', alignItems: 'center', paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  avatar: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primary,
    justifyContent: 'center', alignItems: 'center', marginRight: 12,
  },
  avatarText: { color: colors.onPrimary, fontWeight: 'bold', fontSize: 16 },
  name: { fontSize: 15, fontWeight: '600', color: colors.text },
  handle: { fontSize: 13, color: colors.textDim, marginTop: 1 },
  empty: { textAlign: 'center', color: colors.textDim, marginTop: 40, fontSize: 14, paddingHorizontal: 24 },
  footer: { padding: 16, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.card },
  button: { borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  buttonText: { fontSize: 16, fontWeight: '700' },
});
