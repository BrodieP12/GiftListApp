import React from 'react';
import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { SendToChatSheet } from './SendToChatSheet';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
const person = (id: string, givenName: string) => ({
  id, givenName, displayName: id, email: '', familyName: '', photoURL: null,
});
jest.mock('../../hooks/useConversations', () => ({
  useConversations: () => ({
    loading: false,
    conversations: [
      { id: 'with-sam', createdAt: null, kind: 'direct', participants: [person('sam', 'Sam')] },
      { id: 'givers', createdAt: null, kind: 'list', listTitle: 'Sam’s 30th', participants: [person('jo', 'Jordan')] },
    ],
  }),
}));
jest.mock('../../hooks/useFriends', () => ({
  useFriends: () => ({
    accepted: [
      { id: 'f1', userId: 'me', friendId: 'sam', status: 'accepted', createdAt: null, profile: person('sam', 'Sam') },
      { id: 'f2', userId: 'kim', friendId: 'me', status: 'accepted', createdAt: null, profile: person('kim', 'Kim') },
    ],
  }),
}));
jest.mock('../../services/MessageService', () => {
  const actual = jest.requireActual('../../services/MessageService');
  return {
    ...actual,
    MessageService: { sendMessage: jest.fn(async () => {}), getOrCreateConversation: jest.fn(async () => 'new-chat') },
  };
});
jest.mock('../../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
const { MessageService } = jest.requireMock('../../services/MessageService');

const card = { kind: 'item' as const, id: 'i1', fallback: 'Shared an item: Bike' };

// Unmounted after each test, so the list's render timers don't fire later.
const mounted: renderer.ReactTestRenderer[] = [];
afterEach(() => mounted.splice(0).forEach((tree) => act(() => tree.unmount())));

function render(userId = 'me') {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <SendToChatSheet visible userId={userId} card={card} ownerId="sam" ownerName="Sam" onClose={jest.fn()} />
    );
  });
  mounted.push(tree);
  return tree;
}
const press = (tree: renderer.ReactTestRenderer, testID: string) =>
  act(() => tree.root.find((n) => n.props.testID === testID && n.props.onPress).props.onPress());
const has = (tree: renderer.ReactTestRenderer, testID: string) =>
  tree.root.findAll((n) => n.props.testID === testID).length > 0;

describe('SendToChatSheet', () => {
  it('offers chats, then friends without one', () => {
    const tree = render();
    const labels = tree.root.findAll((n) => n.type === Text).map((n) => n.props.children);
    expect(labels).toEqual(expect.arrayContaining(['Sam', 'Sam’s 30th · givers', 'Kim']));
    expect(labels.filter((l) => l === 'Sam')).toHaveLength(1);
  });

  it('says what the list’s owner will see before sending to them', () => {
    const tree = render();
    expect(has(tree, 'owner-warning')).toBe(false);
    press(tree, 'target-chat-with-sam');
    expect(has(tree, 'owner-warning')).toBe(true);
    press(tree, 'target-chat-givers');
    expect(has(tree, 'owner-warning')).toBe(false);
  });

  it('starts a chat with a friend when there isn’t one yet', async () => {
    const tree = render();
    press(tree, 'target-friend-kim');
    await act(async () => { await tree.root.find((n) => n.props.testID === 'send-card' && n.props.onPress).props.onPress(); });
    expect(MessageService.getOrCreateConversation).toHaveBeenCalledWith('me', 'kim');
    expect(MessageService.sendMessage).toHaveBeenCalledWith('new-chat', 'me', '', card);
  });
});
