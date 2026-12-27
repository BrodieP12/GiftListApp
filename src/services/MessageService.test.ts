import { MessageService, chatDisplayName, cardFallbackText, CANT_SHARE_THAT, MESSAGING_NOT_ALLOWED } from './MessageService';

jest.mock('../api/supabase', () => ({
  supabase: { from: jest.fn(), rpc: jest.fn() },
}));
jest.mock('./realtime', () => ({
  subscribeWithRefetch: jest.fn((_name: string, _changes: unknown, fetch: () => void) => { fetch(); return () => {}; }),
}));

import { supabase } from '../api/supabase';

const profile = (id: string, givenName = '') => ({
  id, email: '', displayName: id, givenName, familyName: '', photoURL: null,
});

describe('MessageService', () => {
  beforeEach(() => jest.clearAllMocks());

  describe('sending', () => {
    it('sends plain text as before', async () => {
      const insert = jest.fn().mockResolvedValue({ error: null });
      (supabase.from as jest.Mock).mockReturnValue({ insert });
      await MessageService.sendMessage('c1', 'u1', '  hi  ');
      expect(insert).toHaveBeenCalledWith({ conversation_id: 'c1', sender_id: 'u1', content: 'hi' });
    });

    it('sends a card with stand-in text for older apps when there is no note', async () => {
      const insert = jest.fn().mockResolvedValue({ error: null });
      (supabase.from as jest.Mock).mockReturnValue({ insert });
      await MessageService.sendMessage('c1', 'u1', ' ', { kind: 'item', id: 'i1', fallback: 'Shared an item: Bike' });
      expect(insert).toHaveBeenCalledWith({
        conversation_id: 'c1', sender_id: 'u1', content: 'Shared an item: Bike',
        card_kind: 'item', card_id: 'i1', content_is_fallback: true,
      });
    });

    it('keeps a note as the text when one is written', async () => {
      const insert = jest.fn().mockResolvedValue({ error: null });
      (supabase.from as jest.Mock).mockReturnValue({ insert });
      await MessageService.sendMessage('c1', 'u1', 'Split this?', { kind: 'list', id: 'l1', fallback: 'Shared a list: X' });
      expect(insert.mock.calls[0][0]).toMatchObject({ content: 'Split this?', content_is_fallback: false });
    });

    it('explains a refused card and a refused message differently', async () => {
      const insert = jest.fn()
        .mockResolvedValueOnce({ error: { code: '42501', message: 'You can only share things you can see' } })
        .mockResolvedValueOnce({ error: { code: '42501', message: 'new row violates row-level security policy' } });
      (supabase.from as jest.Mock).mockReturnValue({ insert });
      await expect(MessageService.sendMessage('c1', 'u1', '', { kind: 'list', id: 'l1', fallback: 'x' }))
        .rejects.toThrow(CANT_SHARE_THAT);
      await expect(MessageService.sendMessage('c1', 'u1', 'hi')).rejects.toThrow(MESSAGING_NOT_ALLOWED);
    });
  });

  describe('chats', () => {
    it('starts, changes, leaves and opens chats through the server', async () => {
      (supabase.rpc as jest.Mock).mockResolvedValue({ data: 'c9', error: null });
      await expect(MessageService.createGroupChat('  Crew ', ['b', 'c'])).resolves.toBe('c9');
      expect(supabase.rpc).toHaveBeenLastCalledWith('create_group_chat', { p_title: 'Crew', p_member_ids: ['b', 'c'] });
      await MessageService.addChatMembers('c9', ['d']);
      expect(supabase.rpc).toHaveBeenLastCalledWith('add_chat_members', { p_conversation_id: 'c9', p_member_ids: ['d'] });
      await MessageService.renameChat('c9', ' Mates ');
      expect(supabase.rpc).toHaveBeenLastCalledWith('rename_chat', { p_conversation_id: 'c9', p_title: 'Mates' });
      await MessageService.leaveChat('c9');
      expect(supabase.rpc).toHaveBeenLastCalledWith('leave_chat', { p_conversation_id: 'c9' });
      await expect(MessageService.openListChat('l1')).resolves.toBe('c9');
      expect(supabase.rpc).toHaveBeenLastCalledWith('open_list_chat', { p_list_id: 'l1' });
    });

    it('passes on the server’s reason, e.g. for the list’s owner', async () => {
      (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: { message: 'Only people giving from this list can use its chat' } });
      await expect(MessageService.openListChat('l1')).rejects.toThrow('Only people giving');
    });

    it('reads a givers’ chat with its list, and falls back on older servers', async () => {
      const inFull = jest.fn().mockResolvedValue({
        data: [{ id: 'c1', created_at: 't', kind: 'list', title: null, list_id: 'l1', lists: { title: 'Sam’s 30th', owner_id: 'sam' } }],
        error: null,
      });
      (supabase.from as jest.Mock).mockReturnValue({ select: jest.fn(() => ({ in: inFull })) });
      (supabase.rpc as jest.Mock).mockResolvedValue({ data: [], error: null });
      const chat = await MessageService.getConversation('c1', 'me');
      expect(chat).toMatchObject({ kind: 'list', listId: 'l1', listTitle: 'Sam’s 30th', listOwnerId: 'sam' });

      const select = jest.fn()
        .mockReturnValueOnce({ in: jest.fn().mockResolvedValue({ data: null, error: { code: '42703' } }) })
        .mockReturnValueOnce({ in: jest.fn().mockResolvedValue({ data: [{ id: 'c1', created_at: 't' }], error: null }) });
      (supabase.from as jest.Mock).mockReturnValue({ select });
      const plain = await MessageService.getConversation('c1', 'me');
      expect(select).toHaveBeenLastCalledWith('id, created_at');
      expect(plain).toMatchObject({ id: 'c1', kind: 'direct' });
    });

    it('lists chats by latest activity, with cards on messages', async () => {
      const tables: Record<string, any> = {
        conversation_participants: {
          select: () => ({ eq: jest.fn().mockResolvedValue({ data: [{ conversation_id: 'old' }, { conversation_id: 'new' }], error: null }) }),
        },
        conversations: {
          select: () => ({
            in: jest.fn().mockResolvedValue({
              data: [
                { id: 'old', created_at: '2026-01-01', kind: 'group', title: 'Crew', list_id: null, lists: null },
                { id: 'new', created_at: '2026-02-01', kind: 'direct', title: null, list_id: null, lists: null },
              ],
              error: null,
            }),
          }),
        },
      };
      (supabase.from as jest.Mock).mockImplementation((t: string) => tables[t]);
      (supabase.rpc as jest.Mock).mockImplementation(async (name: string) => ({
        data: name === 'read_messages'
          ? [{ id: 'm1', conversation_id: 'old', sender_id: 'b', content: 'Shared an item: Bike', created_at: '2026-03-01',
               card_kind: 'item', card_id: 'i1', card: { name: 'Bike', price: '179.99', listId: 'l1', listTitle: 'X', ownerId: 'o' },
               content_is_fallback: true }]
          : [],
        error: null,
      }));

      const onUpdate = jest.fn();
      MessageService.listenToConversations('me', onUpdate, jest.fn());
      await new Promise((resolve) => setImmediate(resolve));
      expect(supabase.rpc).toHaveBeenCalledWith('read_messages', { p_conversation_ids: ['old', 'new'], p_latest_only: true });
      const [chats] = onUpdate.mock.calls[0];
      expect(chats.map((c: any) => c.id)).toEqual(['old', 'new']);
      expect(chats[0].lastMessage).toMatchObject({
        contentIsFallback: true,
        card: { kind: 'item', id: 'i1', name: 'Bike', price: 179.99, listId: 'l1' },
      });
    });
  });

  describe('reading', () => {
    const row = { id: 'm1', conversation_id: 'c1', sender_id: 'b', content: 'Hi', created_at: 't' };
    const flush = () => new Promise((resolve) => setImmediate(resolve));

    it('reads a chat through the server, which decrypts it', async () => {
      (supabase.rpc as jest.Mock).mockResolvedValue({ data: [row], error: null });
      const onUpdate = jest.fn();
      MessageService.listenToMessages('c1', onUpdate, jest.fn());
      await flush();
      expect(supabase.rpc).toHaveBeenCalledWith('read_messages', { p_conversation_ids: ['c1'], p_latest_only: false });
      expect(supabase.from).not.toHaveBeenCalled();
      expect(onUpdate.mock.calls[0][0]).toMatchObject([{ id: 'm1', content: 'Hi' }]);
    });

    it('reads the table only on a server without the function', async () => {
      const order = jest.fn().mockResolvedValue({ data: [row], error: null });
      (supabase.from as jest.Mock).mockReturnValue({ select: () => ({ in: () => ({ order }) }) });
      (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'no function' } });
      const onUpdate = jest.fn();
      MessageService.listenToMessages('c1', onUpdate, jest.fn());
      await flush();
      expect(onUpdate.mock.calls[0][0]).toMatchObject([{ id: 'm1', content: 'Hi' }]);

      // Any other failure is reported, not read around.
      (supabase.from as jest.Mock).mockClear();
      (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: { code: '500', message: 'down' } });
      const onError = jest.fn();
      MessageService.listenToMessages('c1', jest.fn(), onError);
      await flush();
      expect(onError).toHaveBeenCalledWith(new Error('down'));
      expect(supabase.from).not.toHaveBeenCalled();
    });

    it('gets a new message’s text, unless a newer one has followed it', async () => {
      (supabase.rpc as jest.Mock).mockResolvedValue({ data: [row], error: null });
      await expect(MessageService.getNewMessageText('c1', 'm1')).resolves.toBe('Hi');
      await expect(MessageService.getNewMessageText('c1', 'm0')).resolves.toBeNull();
      (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: { code: '500', message: 'down' } });
      await expect(MessageService.getNewMessageText('c1', 'm1')).resolves.toBeNull();
    });
  });

  it('names chats for people', () => {
    expect(chatDisplayName({ kind: 'group', title: 'Crew', participants: [] })).toBe('Crew');
    expect(chatDisplayName({ kind: 'list', listTitle: 'Sam’s 30th', participants: [] })).toBe('Sam’s 30th · givers');
    expect(chatDisplayName({ kind: 'direct', participants: [profile('jo', 'Jordan')] })).toBe('Jordan');
    expect(chatDisplayName({ participants: [profile('jo')] })).toBe('jo');
    expect(cardFallbackText('item', 'Bike')).toBe('Shared an item: Bike');
    expect(cardFallbackText('list', ' ')).toBe('Shared a list: a list');
  });
});
