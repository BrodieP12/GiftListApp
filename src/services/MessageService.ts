import { supabase } from '../api/supabase';
import { Conversation, ConversationKind, Message, MessageCard, UserProfile } from '../types/models';
import { mapRowToProfile } from './mappers';
import { subscribeWithRefetch } from './realtime';

/**
 * MessageService
 * --------------
 * Messaging: 1:1 chats between friends, named group chats, and each shared
 * list's givers' chat (which the list's owner can never see). Also sending
 * messages, with an optional item or list card, and live-subscribing to the
 * inbox and to a single thread.
 *
 * Data model: `conversations` (just an id + created_at), `conversation_participants`
 * (join table of `conversation_id`/`user_id` pairs), and `messages`
 * (`conversation_id`, `sender_id`, `content`).
 *
 * Business rules (RLS, migrations 008 and 013):
 * - Conversations are only created by the `create_conversation` RPC, and only
 *   between accepted friends.
 * - A message can only be sent by a participant who is still an accepted
 *   friend of everyone else in the conversation (`can_message`), and is at
 *   most 2000 characters.
 * - A user can only read their own participant rows, so other participants'
 *   profiles come from the `get_conversation_other_participants` RPC.
 * - Group and givers' chats (migration 025) are made and changed only through
 *   RPCs: `create_group_chat`, `add_chat_members`, `rename_chat`, `leave_chat`
 *   and `open_list_chat`. A group can only gain the adder's friends; a givers'
 *   chat only ever holds the list's members, never its owner, and someone who
 *   leaves the list leaves its chat.
 * - A card's contents are filled in by the database from the real item or
 *   list, and only if the sender can see it; the app only says which one.
 * - Message text can be stored encrypted (migration 037), so it's read through
 *   the `read_messages` RPC, never from the table. Realtime rows carry only a
 *   stand-in for the text. Sending is a plain insert; the database encrypts it.
 */

/** Maps a raw `messages` table row (snake_case) to the camelCase `Message` model used by the UI. */
function mapRowToMessage(row: any): Message {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    content: row.content,
    createdAt: row.created_at ?? null,
    card: mapRowToCard(row),
    contentIsFallback: row.content_is_fallback === true,
  };
}

/** The card on a `messages` row, if it has one the app understands. */
function mapRowToCard(row: any): MessageCard | null {
  const kind = row.card_kind;
  const card = row.card;
  if ((kind !== 'item' && kind !== 'list') || !row.card_id || !card || typeof card !== 'object') return null;
  const price = card.price == null ? null : Number(card.price);
  return {
    kind,
    id: row.card_id,
    listId: card.listId ?? null,
    listTitle: card.listTitle ?? null,
    ownerId: card.ownerId ?? null,
    name: card.name ?? null,
    price: price != null && Number.isFinite(price) ? price : null,
    imageUri: card.imageUri ?? null,
    ownerName: card.ownerName ?? null,
    itemCount: card.itemCount == null ? null : Number(card.itemCount),
  };
}

/** Maps a `conversations` row (with its list, for givers' chats) to the model's chat fields. */
function mapRowToChatInfo(row: any): Pick<Conversation, 'kind' | 'title' | 'listId' | 'listTitle' | 'listOwnerId'> {
  const kind: ConversationKind =
    row.kind === 'group' || row.kind === 'list' || row.kind === 'gift' || row.kind === 'exchange' ? row.kind : 'direct';
  const list = Array.isArray(row.lists) ? row.lists[0] : row.lists;
  return {
    kind,
    title: row.title ?? null,
    listId: row.list_id ?? null,
    listTitle: list?.title ?? null,
    listOwnerId: list?.owner_id ?? null,
  };
}

/** The `conversations` columns the inbox reads; the plain set works before migration 025. */
const CHAT_COLUMNS = 'id, created_at, kind, title, list_id, lists(title, owner_id)';
const PLAIN_CHAT_COLUMNS = 'id, created_at';

/**
 * Reads `conversations` rows, falling back to the columns every server has
 * if this one hasn't had migration 025 yet.
 */
async function selectConversations(ids: string[]) {
  const full = await supabase.from('conversations').select(CHAT_COLUMNS).in('id', ids);
  if (!full.error) return full;
  return supabase.from('conversations').select(PLAIN_CHAT_COLUMNS).in('id', ids);
}

/**
 * Reads messages through `read_messages`, oldest first, or only each chat's
 * newest one. Falls back to the table if this server hasn't had migration 037
 * yet, where the text is still stored as is.
 */
async function selectMessages(conversationIds: string[], latestOnly: boolean): Promise<{ data: any[] | null; error: any }> {
  const read = await supabase.rpc('read_messages', {
    p_conversation_ids: conversationIds,
    p_latest_only: latestOnly,
  });
  // PGRST202: the server has no such function.
  if (read.error?.code !== 'PGRST202') return read;

  if (!latestOnly) {
    return supabase
      .from('messages')
      .select('*')
      .in('conversation_id', conversationIds)
      .order('created_at', { ascending: true });
  }
  const newest = await Promise.all(conversationIds.map((id) =>
    supabase
      .from('messages')
      .select('*')
      .eq('conversation_id', id)
      .order('created_at', { ascending: false })
      .limit(1)
  ));
  return { data: newest.flatMap((result) => result.data ?? []), error: null };
}

/** Shown when a card is refused because the sender can't see that item or list. */
export const CANT_SHARE_THAT = "You can only share items and lists you can see.";

/** Shown when a message is refused in a group or givers' chat the sender is no longer in. */
export const NOT_IN_CHAT = "You're no longer in this chat.";

/** Most people a group chat can hold (`chat_member_limit()`, migration 025). */
export const MAX_CHAT_MEMBERS = 50;

/** Longest group chat name the database accepts. */
export const MAX_CHAT_TITLE_LENGTH = 60;

/** What to share in a message: an item or a list, by id. */
export interface CardToSend {
  kind: 'item' | 'list';
  id: string;
  /** Text older app versions show in place of the card, e.g. "Shared an item: Espresso machine". */
  fallback: string;
}

/** The stand-in text older app versions show for a card. */
export function cardFallbackText(kind: 'item' | 'list', name: string): string {
  const label = name.trim() || (kind === 'item' ? 'an item' : 'a list');
  return kind === 'item' ? `Shared an item: ${label}` : `Shared a list: ${label}`;
}

/**
 * A chat's name as people see it: a group's or group gift's title,
 * "<list> · givers" for a givers' chat, or the other person's name for a 1:1 chat.
 */
export function chatDisplayName(conversation: Pick<Conversation, 'kind' | 'title' | 'listTitle' | 'participants'>): string {
  if (conversation.kind === 'group') return conversation.title || 'Group chat';
  if (conversation.kind === 'gift') return conversation.title || 'Group gift';
  if (conversation.kind === 'exchange') return conversation.title || 'Gift exchange';
  if (conversation.kind === 'list') return `${conversation.listTitle || 'Shared list'} · givers`;
  const other = conversation.participants[0];
  return other?.givenName || other?.displayName || other?.email || 'Unknown';
}

/** Shown when a message is refused because the two people are no longer friends. */
export const MESSAGING_NOT_ALLOWED = 'You can only message people who are on your friends list.';

/** Longest message the database accepts (migration 013). */
export const MAX_MESSAGE_LENGTH = 2000;

/** Conversations and messages between friends; see the file comment above. */
export const MessageService = {
  /**
   * Finds the existing 1:1 conversation between two users, or creates one if none exists.
   *
   * @param _userIdA - Unused. The RPC determines "who is user A" from `auth.uid()` (the
   *   authenticated caller) rather than a passed-in id, since a client can't be trusted to
   *   self-report its own uid for something used to create DB rows. Kept as a parameter for
   *   call-site symmetry/readability (`getOrCreateConversation(myId, theirId)`).
   * @param userIdB - The other participant to start/find a conversation with.
   *
   * Delegates entirely to the `create_conversation` SECURITY DEFINER RPC (see file header),
   * which looks for an existing conversation containing exactly these two participants and
   * reuses it, or atomically creates a new `conversations` row plus both
   * `conversation_participants` rows if none exists — avoiding duplicate conversations between
   * the same pair of users.
   *
   * @returns The conversation id (existing or newly created).
   * @throws {PostgrestError} If the RPC call fails.
   */
  async getOrCreateConversation(_userIdA: string, userIdB: string): Promise<string> {
    const { data, error } = await supabase.rpc('create_conversation', {
      other_user_id: userIdB,
    });
    if (error) throw error;
    return data as string;
  },

  /**
   * Sends a message into an existing conversation.
   *
   * @param conversationId - The target conversation. RLS ("Friends can send messages")
   *   requires the caller to be a participant and still friends with the others.
   * @param senderId - Written as `sender_id`; RLS requires this to equal `auth.uid()`, so a
   *   user can only send messages as themselves.
   * @param content - Message body; trimmed before storage.
   *
   * @throws {Error} `MESSAGING_NOT_ALLOWED` text if RLS rejects the insert (no longer
   *   friends, not a participant), or the database error otherwise.
   */
  async sendMessage(conversationId: string, senderId: string, content: string, card?: CardToSend): Promise<void> {
    const text = content.trim();
    const row: Record<string, unknown> = {
      conversation_id: conversationId,
      sender_id: senderId,
      // The database needs some text; older app versions show it in place of the card.
      content: text || card?.fallback || '',
    };
    if (card) {
      row.card_kind = card.kind;
      row.card_id = card.id;
      row.content_is_fallback = !text;
    }
    const { error } = await supabase.from('messages').insert(row);
    if (error) {
      // The card check (migration 025) uses the same code as row-level
      // security, so pass its own reason through.
      if (error.message?.includes('only share things')) throw new Error(CANT_SHARE_THAT);
      // 42501: row-level security refused the insert.
      if (error.code === '42501') throw new Error(MESSAGING_NOT_ALLOWED);
      throw error;
    }
  },

  /**
   * One conversation with its chat details and the other people in it, for
   * the chat screen's title and the group info screen.
   *
   * @returns The conversation, or null if the caller isn't in it.
   * @throws {PostgrestError} If the query fails.
   */
  async getConversation(conversationId: string, userId: string): Promise<Conversation | null> {
    const { data, error } = await selectConversations([conversationId]);
    if (error) throw error;
    const row: any = (data ?? [])[0];
    if (!row) return null;
    const { data: others } = await supabase.rpc('get_conversation_other_participants', {
      p_user_id: userId,
      p_conv_ids: [conversationId],
    });
    return {
      id: row.id,
      createdAt: row.created_at ?? null,
      participants: (others ?? []).map(mapRowToProfile),
      ...mapRowToChatInfo(row),
    };
  },

  /**
   * Starts a named group chat with some of the caller's friends.
   * @returns The new conversation's id.
   * @throws {Error} The database's reason (not friends, too many people, no name).
   */
  async createGroupChat(title: string, memberIds: string[]): Promise<string> {
    const { data, error } = await supabase.rpc('create_group_chat', {
      p_title: title.trim(),
      p_member_ids: memberIds,
    });
    if (error) throw new Error(error.message);
    return data as string;
  },

  /** Adds some of the caller's friends to a group chat they're in. */
  async addChatMembers(conversationId: string, memberIds: string[]): Promise<void> {
    const { error } = await supabase.rpc('add_chat_members', {
      p_conversation_id: conversationId,
      p_member_ids: memberIds,
    });
    if (error) throw new Error(error.message);
  },

  /** Renames a group chat; anyone in it can. */
  async renameChat(conversationId: string, title: string): Promise<void> {
    const { error } = await supabase.rpc('rename_chat', {
      p_conversation_id: conversationId,
      p_title: title.trim(),
    });
    if (error) throw new Error(error.message);
  },

  /** Leaves a group or givers' chat. A group with nobody left is deleted. */
  async leaveChat(conversationId: string): Promise<void> {
    const { error } = await supabase.rpc('leave_chat', { p_conversation_id: conversationId });
    if (error) throw new Error(error.message);
  },

  /**
   * Opens a shared list's givers' chat, making it if it's the first time and
   * adding the caller. Refused for the list's owner and for anyone not on it.
   * @returns The conversation's id.
   */
  async openListChat(listId: string): Promise<string> {
    const { data, error } = await supabase.rpc('open_list_chat', { p_list_id: listId });
    if (error) throw new Error(error.message);
    return data as string;
  },

  /**
   * The text of a message that just arrived, for its notification.
   *
   * @returns The text, or null if it can't be read or a newer message has
   *   already followed it.
   */
  async getNewMessageText(conversationId: string, messageId: string): Promise<string | null> {
    const { data, error } = await selectMessages([conversationId], true);
    if (error) return null;
    return (data ?? []).find((row) => row.id === messageId)?.content ?? null;
  },

  /**
   * Subscribes to live updates for `userId`'s conversation inbox: the list of conversations
   * they're part of, each with the other participant(s)' profile and a preview of the last
   * message.
   *
   * @param userId - The user whose inbox to track.
   * @param onUpdate - Called with the full current `Conversation[]` (newest first) every time
   *   the data is (re)fetched, including once immediately with the initial load.
   * @param onError - Called if the participation or conversation-metadata queries fail (the
   *   "other participants" RPC and last-message lookups are best-effort and don't trigger this
   *   — see below).
   * @returns An unsubscribe function that removes the realtime channel; must be called on
   *   unmount to avoid leaked subscriptions.
   *
   * The fetch is assembled in several steps, each working around the RLS rules described in the file header:
   * 1. Read the caller's own `conversation_participants` rows (`user_id = userId` — allowed
   *    directly since RLS trivially permits reading your own rows) to get the set of
   *    conversation ids they're in. Empty set short-circuits to `onUpdate([])`.
   * 2. Read basic `conversations` metadata for those ids.
   * 3. Call `get_conversation_other_participants` (SECURITY DEFINER RPC) to fetch the *other*
   *    participant(s)' profiles per conversation in one trusted call, instead of querying
   *    `conversation_participants` directly (which RLS can't safely allow for other users'
   *    rows without recursion).
   * 4. Fetch each conversation's most recent message to build the inbox preview snippet.
   * 5. Merge all of the above into `Conversation` objects and hand them to `onUpdate`.
   *
   * Refetches on any `messages` INSERT, or any `conversation_participants` INSERT for this
   * user (i.e. being added to a new conversation) — not on every possible participant change,
   * since that table's writes for other users aren't visible/relevant here.
   */
  listenToConversations(
    userId: string,
    onUpdate: (conversations: Conversation[]) => void,
    onError: (err: Error) => void
  ): () => void {
    /** Builds the inbox (conversations, other participants, last messages) and reports it. */
    const fetchAndNotify = async () => {
      // Fetch own participation rows (RLS: auth.uid() = user_id)
      const { data: participations, error } = await supabase
        .from('conversation_participants')
        .select('conversation_id')
        .eq('user_id', userId);

      if (error) { onError(new Error(error.message)); return; }
      if (!participations || participations.length === 0) { onUpdate([]); return; }

      const convIds = participations.map((r: any) => r.conversation_id);

      // Fetch conversation metadata
      const { data: convs, error: convErr } = await selectConversations(convIds);

      if (convErr) { onError(new Error(convErr.message)); return; }

      // Fetch other participants via the RPC (bypasses RLS)
      const { data: otherParticipants } = await supabase.rpc('get_conversation_other_participants', {
        p_user_id: userId,
        p_conv_ids: convIds,
      });

      // Group other participants by conversation_id
      const participantsByConv: Record<string, UserProfile[]> = {};
      for (const row of (otherParticipants ?? [])) {
        (participantsByConv[row.conversation_id] ??= []).push(mapRowToProfile(row));
      }

      // Fetch last message per conversation
      const lastMessages: Record<string, Message> = {};
      const { data: newest } = await selectMessages(convIds, true);
      for (const row of newest ?? []) lastMessages[row.conversation_id] = mapRowToMessage(row);

      const conversations: Conversation[] = (convs ?? []).map((row: any) => ({
        id: row.id,
        createdAt: row.created_at ?? null,
        participants: participantsByConv[row.id] ?? [],
        lastMessage: lastMessages[row.id] ?? null,
        ...mapRowToChatInfo(row),
      }));
      // Most recent activity first: the last message, or when the chat began.
      const activity = (c: Conversation) => c.lastMessage?.createdAt ?? c.createdAt ?? '';
      conversations.sort((a, b) => activity(b).localeCompare(activity(a)));

      onUpdate(conversations);
    };

    return subscribeWithRefetch(
      `conversations:user:${userId}`,
      [
        { table: 'messages', event: 'INSERT' },
        { table: 'conversation_participants', event: 'INSERT', filter: `user_id=eq.${userId}` },
      ],
      fetchAndNotify
    );
  },

  /**
   * Subscribes to live updates for a single conversation's message thread.
   *
   * @param conversationId - The conversation to track. RLS ("Participants can view messages")
   *   restricts results to conversations the caller participates in.
   * @param onUpdate - Called with the full current `Message[]` (oldest first) every time the
   *   data is (re)fetched, including once immediately with the initial load.
   * @param onError - Called if the underlying query fails.
   * @returns An unsubscribe function that removes the realtime channel; must be called on
   *   unmount to avoid leaked subscriptions.
   *
   * Refetches on every new INSERT into `messages` for this conversation.
   */
  listenToMessages(
    conversationId: string,
    onUpdate: (messages: Message[]) => void,
    onError: (err: Error) => void
  ): () => void {
    return subscribeWithRefetch(
      `messages:conv:${conversationId}`,
      [{ table: 'messages', event: 'INSERT', filter: `conversation_id=eq.${conversationId}` }],
      async () => {
        const { data, error } = await selectMessages([conversationId], false);
        if (error) { onError(new Error(error.message)); return; }
        onUpdate((data ?? []).map(mapRowToMessage));
      }
    );
  },
};
