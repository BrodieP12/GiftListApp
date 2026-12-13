import { supabase } from '../api/supabase';
import { Conversation, Message, UserProfile } from '../types/models';
import { mapRowToProfile } from './mappers';
import { subscribeWithRefetch } from './realtime';

/**
 * MessageService
 * --------------
 * Direct messaging between friends: finding/creating a 1:1 conversation,
 * sending messages, and live-subscribing to the conversation inbox and to
 * an individual conversation's message thread.
 *
 * Data model: `conversations` (just an id + created_at), `conversation_participants`
 * (join table of `conversation_id`/`user_id` pairs), and `messages`
 * (`conversation_id`, `sender_id`, `content`).
 *
 * Business rules (RLS, migrations 008 and 012):
 * - Conversations are only created by the `create_conversation` RPC, and only
 *   between accepted friends.
 * - A message can only be sent by a participant who is still an accepted
 *   friend of everyone else in the conversation (`can_message`), and is at
 *   most 2000 characters.
 * - A user can only read their own participant rows, so other participants'
 *   profiles come from the `get_conversation_other_participants` RPC.
 */

/** Maps a raw `messages` table row (snake_case) to the camelCase `Message` model used by the UI. */
function mapRowToMessage(row: any): Message {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    content: row.content,
    createdAt: row.created_at ?? null,
  };
}

/** Shown when a message is refused because the two people are no longer friends. */
export const MESSAGING_NOT_ALLOWED = 'You can only message people who are on your friends list.';

/** Longest message the database accepts (migration 012). */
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
  async sendMessage(conversationId: string, senderId: string, content: string): Promise<void> {
    const { error } = await supabase.from('messages').insert({
      conversation_id: conversationId,
      sender_id: senderId,
      content: content.trim(),
    });
    if (error) {
      // 42501: row-level security refused the insert.
      if (error.code === '42501') throw new Error(MESSAGING_NOT_ALLOWED);
      throw error;
    }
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
   * 4. For each conversation, fetch its single most recent message (`order by created_at desc
   *    limit 1`) in parallel (`Promise.all`) to build the inbox preview snippet.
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
      const { data: convs, error: convErr } = await supabase
        .from('conversations')
        .select('id, created_at')
        .in('id', convIds)
        .order('created_at', { ascending: false });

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
      await Promise.all(convIds.map(async (convId: string) => {
        const { data: msgs } = await supabase
          .from('messages')
          .select('*')
          .eq('conversation_id', convId)
          .order('created_at', { ascending: false })
          .limit(1);
        if (msgs && msgs.length > 0) lastMessages[convId] = mapRowToMessage(msgs[0]);
      }));

      const conversations: Conversation[] = (convs ?? []).map((row: any) => ({
        id: row.id,
        createdAt: row.created_at ?? null,
        participants: participantsByConv[row.id] ?? [],
        lastMessage: lastMessages[row.id] ?? null,
      }));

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
        const { data, error } = await supabase
          .from('messages')
          .select('*')
          .eq('conversation_id', conversationId)
          .order('created_at', { ascending: true });

        if (error) { onError(new Error(error.message)); return; }
        onUpdate((data ?? []).map(mapRowToMessage));
      }
    );
  },
};
