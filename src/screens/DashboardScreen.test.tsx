import React from 'react';
import { Alert } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { DashboardScreen } from './DashboardScreen';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'me', givenName: 'Sam' } }) }));
jest.mock('../hooks/useFlag', () => ({ FeatureFlags: {}, useFlag: () => false }));
jest.mock('../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
jest.mock('../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../services/PostHogLogger', () => ({ PostHogLogger: { info: jest.fn() } }));
jest.mock('../services/MessageService', () => ({ MessageService: {} }));
jest.mock('../services/ExchangeService', () => ({
  ExchangeService: { mine: jest.fn(async () => []), join: jest.fn() },
  exchangeIsCurrent: () => true,
  exchangeSubtitle: () => '',
}));
// The modals are stand-ins: these tests only need the Join modal's props.
jest.mock('../components/modals/JoinListModal', () => ({ JoinListModal: () => null }));
jest.mock('../components/modals/CreateList', () => ({ CreateListModal: () => null }));
jest.mock('../components/modals/ShareCodeModal', () => ({ ShareCodeModal: () => null }));
jest.mock('../components/modals/Confirmation', () => ({ ConfirmationModal: () => null }));
jest.mock('../components/exchanges/ExchangeForm', () => ({ ExchangeForm: () => null }));
jest.mock('../components/lists/GiftListRow', () => ({ GiftListRow: () => null }));
jest.mock('../theme/decor/ThemePattern', () => ({ ThemePattern: () => null }));

const mockJoinList = jest.fn(async () => ({ listId: 'theirs' }));
let mockLists = { loading: false, ownedLists: [{ id: 'mine1', ownerId: 'me', title: 'Birthday', shareCode: 'MINE123' }] };
jest.mock('../hooks/useLists', () => ({
  useLists: () => ({
    ...mockLists,
    sharedLists: [],
    createList: jest.fn(),
    archiveList: jest.fn(),
    deleteList: jest.fn(),
    joinList: mockJoinList,
  }),
}));

const { JoinListModal } = jest.requireMock('../components/modals/JoinListModal');

const navigation = { navigate: jest.fn(), setParams: jest.fn(), addListener: jest.fn(() => () => {}), setOptions: jest.fn() };
const mounted: renderer.ReactTestRenderer[] = [];
afterEach(() => mounted.splice(0).forEach((tree) => act(() => tree.unmount())));
beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockLists = { loading: false, ownedLists: [{ id: 'mine1', ownerId: 'me', title: 'Birthday', shareCode: 'MINE123' }] };
});

async function render(joinCode?: string) {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <DashboardScreen navigation={navigation as any} route={{ params: { joinCode } } as any} />,
    );
  });
  mounted.push(tree);
  return tree;
}
const joinModal = (tree: renderer.ReactTestRenderer) => tree.root.findByType(JoinListModal).props;

it('tells the owner they can’t join their own list from an invite link', async () => {
  const tree = await render('MINE123');
  expect(joinModal(tree).visible).toBe(false);
  expect(Alert.alert).toHaveBeenCalledWith('That’s your list', expect.stringContaining('You can’t join a list you own.'), expect.any(Array));

  const openList = (Alert.alert as jest.Mock).mock.calls[0][2].find((b: { text: string }) => b.text === 'Open list');
  openList.onPress();
  expect(navigation.navigate).toHaveBeenCalledWith('ListDetail', { listId: 'mine1', ownerId: 'me' });
});

it('still offers to join someone else’s list from an invite link', async () => {
  const tree = await render('ABC1234');
  expect(joinModal(tree)).toMatchObject({ visible: true, initialCode: 'ABC1234' });
  expect(Alert.alert).not.toHaveBeenCalled();
});

it('waits for the user’s lists before deciding', async () => {
  mockLists = { loading: true, ownedLists: [] };
  const tree = await render('MINE123');
  expect(joinModal(tree).visible).toBe(false);
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(navigation.setParams).not.toHaveBeenCalled();
});

it('blocks a typed code for the user’s own list without calling the server', async () => {
  const tree = await render();
  await act(async () => { await joinModal(tree).onJoin('mine123'); });
  expect(mockJoinList).not.toHaveBeenCalled();
  expect(Alert.alert).toHaveBeenCalledWith('That’s your list', expect.any(String), expect.any(Array));
});

it('joins with a typed code for someone else’s list', async () => {
  const tree = await render();
  await act(async () => { await joinModal(tree).onJoin('ABC1234'); });
  expect(mockJoinList).toHaveBeenCalledWith('ABC1234');
  expect(Alert.alert).toHaveBeenCalledWith('Joined!', 'You now have access to that list.');
});
