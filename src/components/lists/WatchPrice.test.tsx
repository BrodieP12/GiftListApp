import React from 'react';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { percentOff, WatchPriceSheet } from './WatchPrice';
import { chartPoints } from './PriceHistoryCard';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('../../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
jest.mock('../../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../../services/PriceTrackingService', () => ({
  PriceTrackingService: { watchPrice: jest.fn(), stopWatching: jest.fn(), getMyAlert: jest.fn() },
}));
const { PriceTrackingService } = jest.requireMock('../../services/PriceTrackingService');

const find = (tree: ReactTestRenderer, id: string) =>
  tree.root.find((n) => n.props.testID === id && (n.props.onPress || n.props.onChangeText));

function render(alert: any = null) {
  const onChanged = jest.fn();
  const onClose = jest.fn();
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      <WatchPriceSheet visible itemId="item-1" itemName="Bike" currentPrice={200} alert={alert} onClose={onClose} onChanged={onChanged} />
    );
  });
  return { tree, onChanged, onClose };
}

beforeEach(() => jest.clearAllMocks());

it('works out percent-off targets in whole cents', () => {
  expect(percentOff(199.99, 10)).toBe(179.99);
  expect(percentOff(20, 15)).toBe(17);
});

it('starts at 10% off and saves the chosen target', async () => {
  PriceTrackingService.watchPrice.mockResolvedValue({ id: 'a', itemId: 'item-1', targetPrice: 170, isActive: true });
  const { tree, onChanged, onClose } = render();
  expect(find(tree, 'watch-price-input').props.value).toBe('180.00');

  act(() => find(tree, 'watch-price-15').props.onPress());
  await act(async () => find(tree, 'watch-price-save').props.onPress());
  expect(PriceTrackingService.watchPrice).toHaveBeenCalledWith('item-1', 170);
  expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ targetPrice: 170 }));
  expect(onClose).toHaveBeenCalled();
});

it('refuses an empty or zero price', async () => {
  const { tree } = render();
  act(() => find(tree, 'watch-price-input').props.onChangeText('0'));
  await act(async () => find(tree, 'watch-price-save').props.onPress());
  expect(PriceTrackingService.watchPrice).not.toHaveBeenCalled();
});

it('lets someone already watching stop', async () => {
  PriceTrackingService.stopWatching.mockResolvedValue(undefined);
  const { tree, onChanged } = render({ id: 'a', itemId: 'item-1', targetPrice: 150, isActive: true });
  expect(find(tree, 'watch-price-input').props.value).toBe('150.00');
  await act(async () => find(tree, 'watch-price-stop').props.onPress());
  expect(PriceTrackingService.stopWatching).toHaveBeenCalledWith('item-1');
  expect(onChanged).toHaveBeenCalledWith(null);
});

it('scales the chart so the alert line fits', () => {
  const points = [100, 80, 90].map((price, i) => ({ price, currency: 'USD', checkedAt: `2026-12-0${i + 1}` }));
  const { line, targetY } = chartPoints(points, 60);
  expect(line.split(' ')).toHaveLength(3);
  expect(targetY).toBeCloseTo(52); // the lowest value sits at the bottom
  expect(chartPoints(points, null).targetY).toBeNull();
});
