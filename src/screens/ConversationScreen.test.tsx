import React from 'react';
import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { ConversationScreen } from './ConversationScreen';
import { Conversation, Message } from '../types/models';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('@react-navigation/native', () => {
  const { useEffect } = jest.requireActual('react');
  return { useFocusEffect: (fn: () => void) => useEffect(fn, [fn]) };
});
jest.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'me' } }) }));
let mockMessages: Message[] = [];
const mockSend = jest.fn();
jest.mock('../hooks/useConversations', () => ({
  useMessages: () => ({ messages: mockMessages, loading: false, sendMessage: mockSend }),
}));
let mockFlags: Record<string, boolean> = {};
jest.mock('../hooks/useFlag', () => ({
  FeatureFlags: jest.requireActual('../hooks/useFlag').FeatureFlags,
  useFlag: (flag: string) => !!mockFlags[flag],
}));
let mockChat: Conversation | null = null;
jest.mock('../services/MessageService', () => {
  const actual = jest.requireActual('../services/MessageService');
  return { ...actual, MessageService: { getConversation: jest.fn(async () => mockChat) } };
});
jest.mock('../services/UserService', () => ({
  UserService: { getUserProfiles: jest.fn(async () => [{ id: 'sam', givenName: 'Sam', displayName: 'sam' }]) },
}));
jest.mock('../services/ListService', () => ({ ListService: { getList: jest.fn() } }));
jest.mock('../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../components/common/MuteButton', () => ({ MuteButton: () => null }));
jest.mock('../components/messages/ShareCardPicker', () => ({ ShareCardPicker: () => null }));
jest.mock('../config/posthog', () => ({ posthog: { capture: jest.fn() } }));

const person = (id: string, givenName: string) => ({
  id, givenName, displayName: id, email: '', familyName: '', photoURL: null,
});
const message = (id: string, senderId: string, content: string, extra: Partial<Message> = {}): Message => ({
  id, conversationId: 'c1', senderId, content, createdAt: null, ...extra,
});

const mounted: renderer.ReactTestRenderer[] = [];
afterEach(() => mounted.splice(0).forEach((tree) => act(() => tree.unmount())));

async function render() {
  const navigation = { setOptions: jest.fn(), navigate: jest.fn() };
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <ConversationScreen route={{ key: 'k', name: 'Conversation', params: { conversationId: 'c1' } } as any} navigation={navigation as any} />
    );
  });
  await act(async () => { await Promise.resolve(); });
  mounted.push(tree);
  return { tree, navigation };
}

const texts = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAll((n) => n.type === Text).map((n) => [].concat(n.props.children).join(''));
const has = (tree: renderer.ReactTestRenderer, testID: string) =>
  tree.root.findAll((n) => n.props.testID === testID).length > 0;

describe('ConversationScreen', () => {
  beforeEach(() => {
    mockMessages = [];
    mockFlags = {};
    mockChat = null;
  });

  it('tells givers the list’s owner can’t see their chat, by name', async () => {
    mockChat = {
      id: 'c1', createdAt: null, kind: 'list', listId: 'l1', listTitle: 'Sam’s 30th', listOwnerId: 'sam',
      participants: [person('jo', 'Jordan')],
    };
    const { tree, navigation } = await render();
    expect(has(tree, 'givers-privacy')).toBe(true);
    expect(texts(tree)).toContain('Sam can’t see this chat. It’s only for the people giving.');
    const options = navigation.setOptions.mock.calls.at(-1)[0];
    expect(options.title).toBe('Sam’s 30th · givers');
  });

  it('has no privacy banner in other chats', async () => {
    mockChat = { id: 'c1', createdAt: null, kind: 'direct', participants: [person('jo', 'Jordan')] };
    const { tree } = await render();
    expect(has(tree, 'givers-privacy')).toBe(false);
  });

  it('names who sent each message in a group, but not yourself', async () => {
    mockChat = { id: 'c1', createdAt: null, kind: 'group', title: 'Crew', participants: [person('jo', 'Jordan')] };
    mockMessages = [message('m1', 'jo', 'Hey all'), message('m2', 'me', 'Hi!')];
    const { tree } = await render();
    const all = texts(tree);
    expect(all.filter((t) => t === 'Jordan')).toHaveLength(1);
    expect(all).not.toContain('You');
  });

  it('shows a card without its stand-in text, and with a written note', async () => {
    mockChat = { id: 'c1', createdAt: null, kind: 'direct', participants: [person('jo', 'Jordan')] };
    const card = { kind: 'item' as const, id: 'i1', listId: 'l1', listTitle: 'Sam’s 30th', ownerId: 'sam', name: 'Bike', price: 179.99 };
    mockMessages = [
      message('m1', 'jo', 'Shared an item: Bike', { card, contentIsFallback: true }),
      message('m2', 'jo', 'Split it?', { card: { ...card, id: 'i2' }, contentIsFallback: false }),
    ];
    const { tree } = await render();
    expect(has(tree, 'card-item-i1')).toBe(true);
    const all = texts(tree);
    expect(all).not.toContain('Shared an item: Bike');
    expect(all).toContain('Split it?');
  });

  it('offers sharing only with the chat-cards flag', async () => {
    mockChat = { id: 'c1', createdAt: null, kind: 'direct', participants: [person('jo', 'Jordan')] };
    let { tree } = await render();
    expect(has(tree, 'chat-attach')).toBe(false);
    mockFlags = { 'chat-cards': true };
    ({ tree } = await render());
    expect(has(tree, 'chat-attach')).toBe(true);
  });
});
