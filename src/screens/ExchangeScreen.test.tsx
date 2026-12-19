import React from 'react';
import { Alert, Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { ExchangeScreen, exchangeInvite } from './ExchangeScreen';
import { ExchangeDetails } from '../services/ExchangeService';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@react-native-community/datetimepicker', () => () => null);
const mockNavigation = { navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() };
jest.mock('@react-navigation/native', () => ({
  useRoute: () => ({ params: { exchangeId: 'x1' } }),
  useNavigation: () => mockNavigation,
}));
let mockMe = 'ana';
jest.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: mockMe } }) }));
jest.mock('../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
jest.mock('../services/ExchangeService', () => {
  const actual = jest.requireActual('../services/ExchangeService');
  return {
    ...actual,
    ExchangeService: {
      details: jest.fn(),
      draw: jest.fn(async () => {}),
      setWish: jest.fn(async () => {}),
      setExclusion: jest.fn(async () => {}),
      leave: jest.fn(async () => {}),
      remove: jest.fn(async () => {}),
      removeMember: jest.fn(async () => {}),
      update: jest.fn(async () => {}),
    },
  };
});
const { ExchangeService } = jest.requireMock('../services/ExchangeService');

const exchange = (extra: Partial<ExchangeDetails> = {}): ExchangeDetails => ({
  id: 'x1', name: 'Office Santa', budget: 25, giftDate: '2026-12-23', organiserId: 'ana', organiserName: 'Ana',
  code: 'ABC1234', status: 'open', conversationId: 'c1', myWish: null,
  members: [
    { userId: 'ana', name: 'Ana', hasWish: false },
    { userId: 'ben', name: 'Ben', hasWish: true },
    { userId: 'cat', name: 'Cat', hasWish: false },
  ],
  exclusions: [], match: null, ...extra,
});

const mounted: renderer.ReactTestRenderer[] = [];
afterEach(() => mounted.splice(0).forEach((t) => act(() => t.unmount())));
async function render() {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<ExchangeScreen />); });
  await act(async () => { await Promise.resolve(); });
  mounted.push(tree);
  return tree;
}
const texts = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAll((n) => n.type === Text).map((n) => [].concat(n.props.children).flat().join(''));
const press = (tree: renderer.ReactTestRenderer, id: string) =>
  tree.root.find((n) => n.props.testID === id && n.props.onPress).props.onPress();
const has = (tree: renderer.ReactTestRenderer, id: string) => tree.root.findAll((n) => n.props.testID === id).length > 0;

beforeEach(() => {
  jest.clearAllMocks();
  mockMe = 'ana';
});

it('shows the organiser the code, the people and Draw names', async () => {
  ExchangeService.details.mockResolvedValue(exchange());
  const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.[1].onPress?.());
  const tree = await render();
  expect(texts(tree)).toEqual(expect.arrayContaining(['ABC1234', 'You’re organising this', '3 people', 'Draw names']));
  await act(async () => press(tree, 'exchange-draw'));
  expect(ExchangeService.draw).toHaveBeenCalledWith('x1');
  alert.mockRestore();
});

it('needs three people to draw', async () => {
  ExchangeService.details.mockResolvedValue(exchange({ members: exchange().members.slice(0, 2) }));
  const tree = await render();
  expect(texts(tree)).toContain('Draw names (needs 3 people)');
});

it('keeps a pair apart', async () => {
  ExchangeService.details.mockResolvedValue(exchange());
  const tree = await render();
  act(() => press(tree, 'exchange-add-pair'));
  act(() => press(tree, 'pair-ben'));
  act(() => press(tree, 'pair-cat'));
  await act(async () => press(tree, 'pair-save'));
  expect(ExchangeService.setExclusion).toHaveBeenCalledWith('x1', 'ben', 'cat', true);
});

it('shows others no organiser tools, and lets them save a note', async () => {
  mockMe = 'ben';
  ExchangeService.details.mockResolvedValue(exchange());
  const tree = await render();
  expect(has(tree, 'exchange-draw')).toBe(false);
  expect(has(tree, 'exchange-add-pair')).toBe(false);
  act(() => tree.root.find((n) => n.props.testID === 'exchange-wish' && n.props.onChangeText).props.onChangeText('Coffee'));
  await act(async () => press(tree, 'exchange-wish-save'));
  expect(ExchangeService.setWish).toHaveBeenCalledWith('x1', 'Coffee');
});

it('reveals who you got after the draw, with their note', async () => {
  mockMe = 'ben';
  ExchangeService.details.mockResolvedValue(exchange({ status: 'drawn', match: { userId: 'cat', name: 'Cat', wish: 'Books' } }));
  const tree = await render();
  expect(has(tree, 'exchange-match-name')).toBe(false);
  act(() => press(tree, 'exchange-reveal'));
  expect(texts(tree)).toEqual(expect.arrayContaining(['Cat', 'Their note: Books', 'Budget: $25']));
  expect(has(tree, 'exchange-leave')).toBe(false);
});

it('opens the chat', async () => {
  ExchangeService.details.mockResolvedValue(exchange());
  const tree = await render();
  act(() => press(tree, 'exchange-chat'));
  expect(mockNavigation.navigate).toHaveBeenCalledWith('MessagesTab', { screen: 'Conversation', params: { conversationId: 'c1' }, initial: false });
});

it('words the invite', () => {
  expect(exchangeInvite({ name: 'Office Santa', code: 'ABC1234' })).toContain('enter ABC1234');
});
