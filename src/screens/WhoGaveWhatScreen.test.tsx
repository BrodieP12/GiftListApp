import React from 'react';
import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { WhoGaveWhatScreen, thanksHeading } from './WhoGaveWhatScreen';
import { toDay } from '../utils/occasions';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('@react-navigation/native', () => ({ useRoute: () => ({ params: { listId: 'l1' } }) }));
jest.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'me' } }) }));
jest.mock('../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
jest.mock('../services/ListService', () => ({
  ListService: {
    getMembers: jest.fn(async () => []),
    getList: jest.fn(async () => ({ id: 'l1', title: 'Christmas', occasionKind: 'christmas', occasionDate: '2026-12-25', occasionRepeats: false })),
  },
}));
jest.mock('../services/UserService', () => ({
  UserService: { getUserProfiles: jest.fn(async (ids: string[]) => ids.map((id) => ({ id, givenName: id === 'kim' ? 'Kim' : 'Jo' }))) },
}));
jest.mock('../services/ThankYouService', () => {
  const actual = jest.requireActual('../services/ThankYouService');
  return {
    ...actual,
    ThankYouService: {
      getGiftGivers: jest.fn(),
      getOtherGifts: jest.fn(async () => []),
      setThanked: jest.fn(async () => {}),
      sendThankYou: jest.fn(async () => 'c1'),
      addOtherGift: jest.fn(),
      setOtherThanked: jest.fn(),
      removeOtherGift: jest.fn(),
    },
  };
});
const { ThankYouService } = jest.requireMock('../services/ThankYouService');
const { ListService } = jest.requireMock('../services/ListService');

const gift = (itemId: string, itemName: string, giverName: string, thankedAt: string | null = null) => ({
  itemId, itemName, imageUri: null, giverId: giverName.toLowerCase(), giverName, occasionOn: '2026-12-25', thankedAt, message: null,
});

const mounted: renderer.ReactTestRenderer[] = [];
afterEach(() => mounted.splice(0).forEach((tree) => act(() => tree.unmount())));

async function render() {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<WhoGaveWhatScreen />);
  });
  await act(async () => { await Promise.resolve(); });
  mounted.push(tree);
  return tree;
}
const texts = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAll((n) => n.type === Text).map((n) => [].concat(n.props.children).join(''));
const press = (tree: renderer.ReactTestRenderer, id: string) =>
  tree.root.find((n) => n.props.testID === id && n.props.onPress).props.onPress();

beforeEach(() => jest.clearAllMocks());

it('shows who gave what and how many are thanked', async () => {
  ThankYouService.getGiftGivers.mockResolvedValue([gift('i1', 'Bike', 'Jo'), gift('i2', 'Book', 'Kim', '2026-12-26T10:00:00Z')]);
  const tree = await render();
  const all = texts(tree);
  expect(all).toEqual(expect.arrayContaining(['Bike', 'from Jo', 'Book', 'from Kim', '1 of 2 thanked', 'Thanked', 'Thank']));
  expect(all.join(' ')).toContain('People choose whether to tell you what they gave');
  expect(all).toContain('Only you can see this page.');
});

it('keeps the surprise before the day', async () => {
  ThankYouService.getGiftGivers.mockRejectedValue(new Error('Gifts are shown after the day'));
  const tree = await render();
  expect(texts(tree)).toContain('Still a surprise');
});

it('says the same about missing gifts whatever was shared, so it can’t hint at a secret', async () => {
  const note = async () => {
    const tree = await render();
    return [].concat(tree.root.find((n) => n.type === Text && n.props.testID === 'thanks-givers-choose').props.children).join('');
  };
  ThankYouService.getGiftGivers.mockResolvedValue([]);
  const none = await note();
  ThankYouService.getGiftGivers.mockResolvedValue([gift('i1', 'Bike', 'Jo'), gift('i2', 'Book', 'Kim')]);
  expect(await note()).toBe(none);
  expect(none).not.toMatch(/\d/);
});

it('says who is still to come', async () => {
  // A date far enough ahead to be after today, whenever this runs.
  const today = new Date();
  const day = (n: number) => toDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() + n));
  ListService.getMembers.mockResolvedValueOnce([
    { userId: 'jo', celebrateOn: null }, { userId: 'kim', celebrateOn: day(14) },
  ]);
  ThankYouService.getGiftGivers.mockResolvedValue([{ ...gift('i1', 'Bike', 'Jo'), occasionOn: day(-2) }]);
  const all = texts(await render()).join(' ');
  expect(all).toContain('You’re still to celebrate with Kim (');
  expect(all).not.toContain('Jo (');
});

it('sends a thank-you from the sheet and ticks the gift', async () => {
  ThankYouService.getGiftGivers.mockResolvedValue([gift('i1', 'Bike', 'Jo')]);
  const tree = await render();
  act(() => press(tree, 'thanks-thank-i1'));
  expect(texts(tree)).toContain('Say thank you to Jo');
  act(() => press(tree, 'thank-you-phrase-0'));
  await act(async () => press(tree, 'thank-you-send'));
  expect(ThankYouService.sendThankYou).toHaveBeenCalledWith('l1', 'i1', 'Thank you so much for the Bike!');
  expect(texts(tree)).toContain('1 of 1 thanked');
});

it('can just mark a gift as thanked', async () => {
  ThankYouService.getGiftGivers.mockResolvedValue([gift('i1', 'Bike', 'Jo')]);
  const tree = await render();
  act(() => press(tree, 'thanks-thank-i1'));
  await act(async () => press(tree, 'thank-you-just-mark'));
  expect(ThankYouService.setThanked).toHaveBeenCalledWith('l1', 'i1', true);
  expect(ThankYouService.sendThankYou).not.toHaveBeenCalled();
});

it('words the heading for the day', () => {
  const today = new Date(2026, 11, 27);
  expect(thanksHeading({ title: 'Christmas', occasionKind: 'christmas' }, new Date(2026, 11, 25), today)).toBe('Christmas was 2 days ago');
  expect(thanksHeading({ title: 'x', occasionKind: 'birthday' }, today, today)).toBe('Your birthday is today');
  // Celebrated early with someone, so the page is open before the day.
  expect(thanksHeading({ title: 'Christmas', occasionKind: 'christmas' }, new Date(2026, 11, 31), today)).toMatch(/^Christmas is .*31/);
});
