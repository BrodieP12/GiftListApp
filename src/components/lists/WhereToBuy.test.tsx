import React from 'react';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { whereToBuySummary, WhereToBuyRow } from './WhereToBuy';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('../../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
jest.mock('../common/RetailerIcon', () => ({ RetailerIcon: () => null }));
jest.mock('../../utils/url', () => ({
  ...jest.requireActual('../../utils/url'),
  openItemLink: jest.fn(),
}));
jest.mock('../../services/OffersService', () => ({
  ...jest.requireActual('../../services/OffersService'),
  OffersService: { findOffers: jest.fn() },
}));
const { OffersService } = jest.requireMock('../../services/OffersService');
const { openItemLink } = jest.requireMock('../../utils/url');

const target = { domain: 'target.com', url: 'https://target.com/p', title: 'Bike', price: 169.99, currency: 'USD' };
const saved = { searchedAt: '2026-12-01T00:00:00Z', offers: [target, { ...target, domain: 'rei.com', url: 'https://rei.com/p', price: null }] };

function render(extra: object = {}) {
  const onFound = jest.fn();
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      <WhereToBuyRow
        itemId="item-1" itemName="Bike" url="https://www.walmart.com/ip/1" price={179.99}
        saved={null} isOwner={false} shopIcons onFound={onFound} {...extra}
      />
    );
  });
  return { tree, onFound };
}
const press = (tree: ReactTestRenderer, id: string) =>
  act(async () => tree.root.find((n) => n.props.testID === id && n.props.onPress).props.onPress());
const has = (tree: ReactTestRenderer, id: string) => tree.root.findAll((n) => n.props.testID === id).length > 0;

beforeEach(() => jest.clearAllMocks());

it('sums up the shops before and after a search', () => {
  expect(whereToBuySummary(null, 179.99)).toBe('Compare prices at other shops');
  expect(whereToBuySummary(saved as any, 179.99)).toBe('3 shops · from $169.99');
  expect(whereToBuySummary({ searchedAt: 'x', offers: [] }, null)).toBe('1 shop');
});

it('searches other shops the first time it opens, and lists the list\'s own shop first', async () => {
  OffersService.findOffers.mockResolvedValue(saved);
  const { tree, onFound } = render();
  await press(tree, 'where-to-buy');
  expect(OffersService.findOffers).toHaveBeenCalledWith('item-1');
  expect(onFound).toHaveBeenCalledWith('item-1', saved);
  expect(has(tree, 'shop-own')).toBe(true);
});

it('uses today\'s results without searching again', async () => {
  const { tree } = render({ saved });
  await press(tree, 'where-to-buy');
  expect(OffersService.findOffers).not.toHaveBeenCalled();
  expect(has(tree, 'shop-target.com')).toBe(true);
  expect(has(tree, 'shop-rei.com')).toBe(true);

  await press(tree, 'shop-target.com');
  expect(openItemLink).toHaveBeenCalledWith('https://target.com/p', expect.anything());
});

it('offers a retry when the search fails', async () => {
  OffersService.findOffers.mockRejectedValueOnce(new Error('down'));
  const { tree } = render();
  await press(tree, 'where-to-buy');
  expect(has(tree, 'where-to-buy-retry')).toBe(true);
  OffersService.findOffers.mockResolvedValue(saved);
  await press(tree, 'where-to-buy-retry');
  expect(OffersService.findOffers).toHaveBeenCalledTimes(2);
});
