import React from 'react';
import { Alert, Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { ShareGiftsCard, shareSummary } from './ShareGiftsCard';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('../../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
jest.mock('../../services/ThankYouService', () => ({
  ThankYouService: { getMyPastGifts: jest.fn(), setGiftShared: jest.fn(async () => {}) },
}));
const { ThankYouService } = jest.requireMock('../../services/ThankYouService');
const { posthog } = jest.requireMock('../../config/posthog');

const gift = (itemId: string, itemName: string, shared: boolean | null = null) => ({ itemId, itemName, shared });
const mounted: renderer.ReactTestRenderer[] = [];
afterEach(() => mounted.splice(0).forEach((tree) => act(() => tree.unmount())));
beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

async function render(gifts: ReturnType<typeof gift>[]) {
  ThankYouService.getMyPastGifts.mockResolvedValue(gifts);
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<ShareGiftsCard listId="l1" ownerName="Sam" />); });
  mounted.push(tree);
  return tree;
}
const button = (tree: renderer.ReactTestRenderer, id: string) =>
  tree.root.find((n) => n.props.testID === id && n.props.onPress);
const has = (tree: renderer.ReactTestRenderer, id: string) => tree.root.findAll((n) => n.props.testID === id).length > 0;
const texts = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAll((n) => n.type === Text).map((n) => [].concat(n.props.children).join('')).join(' ');

it('shows nothing when there is nothing to ask', async () => {
  expect((await render([])).toJSON()).toBeNull();
});

it('asks with neither choice picked, and says it’s secret until then', async () => {
  const tree = await render([gift('i1', 'Bike')]);
  expect(texts(tree)).toContain('Tell Sam what you gave?');
  expect(texts(tree)).toContain('Sam can’t see your gifts unless you say so');
  expect(button(tree, 'share-tell-i1').props.accessibilityState.checked).toBe(false);
  expect(button(tree, 'share-secret-i1').props.accessibilityState.checked).toBe(false);
});

it('saves each answer, without recording which it was', async () => {
  const tree = await render([gift('i1', 'Bike'), gift('i2', 'Mug')]);
  await act(async () => button(tree, 'share-tell-i1').props.onPress());
  await act(async () => button(tree, 'share-secret-i2').props.onPress());
  expect(ThankYouService.setGiftShared.mock.calls).toEqual([['i1', true], ['i2', false]]);
  expect(posthog.capture.mock.calls).toEqual([['gift_share_answered'], ['gift_share_answered']]);
  act(() => button(tree, 'share-gifts-done').props.onPress());
  expect(texts(tree)).toContain('Sam can see 1 of your 2 gifts.');
});

it('folds down once answered, and can be changed', async () => {
  const tree = await render([gift('i1', 'Bike', true)]);
  expect(has(tree, 'share-gifts-card')).toBe(false);
  act(() => button(tree, 'share-gifts-change').props.onPress());
  await act(async () => button(tree, 'share-secret-i1').props.onPress());
  expect(ThankYouService.setGiftShared).toHaveBeenCalledWith('i1', false);
  expect(Alert.alert).toHaveBeenCalledWith('Hidden again', 'Sam may already have seen it.');
});

it('leaves the choice as it was when saving fails', async () => {
  ThankYouService.setGiftShared.mockRejectedValueOnce(new Error('offline'));
  const tree = await render([gift('i1', 'Bike')]);
  await act(async () => button(tree, 'share-tell-i1').props.onPress());
  expect(button(tree, 'share-tell-i1').props.accessibilityState.checked).toBe(false);
  expect(Alert.alert).toHaveBeenCalledWith('Couldn’t save that', expect.any(String));
});

it('sums up the answers', () => {
  expect(shareSummary([gift('a', 'A', false)], 'Sam')).toBe('You’re keeping what you gave secret from Sam.');
  expect(shareSummary([gift('a', 'A', true)], 'Sam')).toBe('Sam can see what you gave.');
});
