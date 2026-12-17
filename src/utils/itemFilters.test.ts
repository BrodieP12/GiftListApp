import { GiftItemUI } from '../types/models';
import { applyItemView, DEFAULT_ITEM_VIEW, itemCountLabel, matchesSearch, sortByPrice } from './itemFilters';

const item = (name: string, extra: Partial<GiftItemUI> = {}): GiftItemUI => ({
  id: name, listId: 'l', name, substitutions: false, createdAt: null, claimStatus: null, ...extra,
});
const names = (items: GiftItemUI[]) => items.map((i) => i.name);

describe('sortByPrice', () => {
  const items = [item('Mid', { price: 50 }), item('None'), item('Cheap', { price: 5 }), item('Dear', { price: 500 }), item('Zero', { price: 0 })];

  it('sorts cheapest first, unpriced last', () => {
    expect(names(sortByPrice(items, 'low'))).toEqual(['Cheap', 'Mid', 'Dear', 'None', 'Zero']);
  });

  it('sorts dearest first, unpriced still last', () => {
    expect(names(sortByPrice(items, 'high'))).toEqual(['Dear', 'Mid', 'Cheap', 'None', 'Zero']);
  });

  it('keeps the order of equal prices', () => {
    expect(names(sortByPrice([item('A', { price: 1 }), item('B', { price: 1 })], 'high'))).toEqual(['A', 'B']);
  });
});

describe('matchesSearch', () => {
  const bike = item('Red road bike', {
    description: 'Size 56, café racer',
    tags: ['Outdoors'],
    url: 'https://www.amazon.com/dp/B0',
  });

  it('matches word starts across name, description, tags and shop', () => {
    expect(matchesSearch(bike, 'bik')).toBe(true);
    expect(matchesSearch(bike, 'RED  Bike')).toBe(true);
    expect(matchesSearch(bike, 'cafe')).toBe(true);
    expect(matchesSearch(bike, 'outdoor')).toBe(true);
    expect(matchesSearch(bike, 'amazon')).toBe(true);
    expect(matchesSearch(bike, '')).toBe(true);
  });

  it('needs every word to match', () => {
    expect(matchesSearch(bike, 'red kite')).toBe(false);
    expect(matchesSearch(bike, 'ike')).toBe(false);
  });
});

describe('applyItemView', () => {
  const items = [
    item('Kite', { price: 20, tags: ['Outdoors'] }),
    item('Bike', { price: 250, tags: ['outdoors'], claimStatus: { itemId: 'Bike', claimedBy: 'u2', listOwnerId: 'o', claimedAt: null } }),
    item('Book', { price: 15, priority: 'high' }),
  ];

  it('combines filters, search and sort', () => {
    expect(names(applyItemView(items, { ...DEFAULT_ITEM_VIEW, unclaimedOnly: true }))).toEqual(['Kite', 'Book']);
    expect(names(applyItemView(items, { ...DEFAULT_ITEM_VIEW, tag: 'OUTDOORS', sort: 'price', priceDirection: 'high' }))).toEqual(['Bike', 'Kite']);
    expect(names(applyItemView(items, { ...DEFAULT_ITEM_VIEW, onlyIds: new Set(['Book']) }))).toEqual(['Book']);
    expect(names(applyItemView(items, { ...DEFAULT_ITEM_VIEW, search: 'b', sort: 'priority' }))).toEqual(['Book', 'Bike']);
  });
});

describe('itemCountLabel', () => {
  it('counts, and says what is hidden', () => {
    expect(itemCountLabel(1, 1)).toBe('1 item');
    expect(itemCountLabel(4, 4)).toBe('4 items');
    expect(itemCountLabel(2, 4)).toBe('2 of 4 items');
  });
});
