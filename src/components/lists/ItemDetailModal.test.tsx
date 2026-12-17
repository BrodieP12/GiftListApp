import React from 'react';
import { Text } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import * as Clipboard from 'expo-clipboard';
import { ItemDetailModal, COPIED_FEEDBACK_MS } from './ItemDetailModal';
import { GiftItemUI } from '../../types/models';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn().mockResolvedValue(true) }));
jest.mock('../../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
jest.mock('../common/PhotoCarousel', () => ({ PhotoCarousel: () => null }));
jest.mock('../common/RetailerIcon', () => ({ RetailerIcon: () => null }));
jest.mock('./PriceHistoryCard', () => ({ PriceHistoryCard: () => null }));
jest.mock('./WatchPrice', () => ({ WatchPriceRow: () => null }));
jest.mock('./WhereToBuy', () => ({ WhereToBuyRow: () => null }));
const { posthog } = jest.requireMock('../../config/posthog');

const item = {
  id: 'item-1',
  name: 'Headphones',
  url: 'https://example.com/headphones',
  price: 99,
  claimStatus: null,
} as unknown as GiftItemUI;

const render = (element: React.ReactElement) => {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(element);
  });
  return tree;
};

const allText = (tree: ReactTestRenderer) =>
  tree.root.findAllByType(Text).map((node) => [node.props.children].flat().join(''));

const copyButton = (tree: ReactTestRenderer) =>
  tree.root.find((n) => n.props.testID === 'copy-item-link' && typeof n.props.onPress === 'function');

const props = { isOwner: false, currentUserId: 'giver-1', onClose: jest.fn(), onToggleClaim: jest.fn() };

describe('ItemDetailModal copy link', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });
  afterEach(() => jest.useRealTimers());

  it('copies the item URL and shows "Copied!" until the feedback times out', async () => {
    const tree = render(<ItemDetailModal item={item} {...props} />);
    expect(allText(tree)).toContain('Copy Link');

    await act(async () => {
      await copyButton(tree).props.onPress();
    });

    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('https://example.com/headphones');
    expect(posthog.capture).toHaveBeenCalledWith('item_url_copied', { is_owner: false, domain: 'example.com' });
    expect(allText(tree)).toContain('Copied!');

    act(() => {
      jest.advanceTimersByTime(COPIED_FEEDBACK_MS);
    });
    expect(allText(tree)).toContain('Copy Link');
    act(() => tree.unmount());
  });

  it('shows no copy button when the item has no link', () => {
    const tree = render(<ItemDetailModal item={{ ...item, url: '' }} {...props} />);
    expect(tree.root.findAll((n) => n.props.testID === 'copy-item-link')).toHaveLength(0);
    act(() => tree.unmount());
  });
});

describe('ItemDetailModal delete', () => {
  it('offers the owner a Delete Item button that starts deleting the item', () => {
    const onDelete = jest.fn();
    const tree = render(<ItemDetailModal item={item} {...props} isOwner onDelete={onDelete} />);
    const button = tree.root.find((n) => n.props.testID === 'delete-item' && typeof n.props.onPress === 'function');
    act(() => button.props.onPress());
    expect(onDelete).toHaveBeenCalledWith(item);
    act(() => tree.unmount());
  });

  it('shows no Delete Item button to someone who does not own the list', () => {
    const tree = render(<ItemDetailModal item={item} {...props} onDelete={jest.fn()} />);
    expect(tree.root.findAll((n) => n.props.testID === 'delete-item')).toHaveLength(0);
    act(() => tree.unmount());
  });
});

describe('ItemDetailModal priority, tags and added date', () => {
  it('shows the priority, every tag and when it was added', () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 11, 16, 12));
    const tree = render(
      <ItemDetailModal
        item={{ ...item, priority: 'medium', tags: ['Tech', 'Music', 'Travel'], createdAt: new Date(2026, 11, 15, 12).toISOString() }}
        {...props}
      />
    );
    expect(allText(tree)).toEqual(expect.arrayContaining(['Would Love', 'Tech', 'Music', 'Travel', 'Added yesterday']));
    act(() => tree.unmount());
    jest.useRealTimers();
  });

  it('shows no priority or tag row when there are none', () => {
    const tree = render(<ItemDetailModal item={{ ...item, priority: null, tags: [] }} {...props} />);
    expect(tree.root.findAll((n) => n.props.testID === 'item-priority-tags')).toHaveLength(0);
    act(() => tree.unmount());
  });
});

describe('ItemDetailModal insights', () => {
  const insights = (extra: object = {}) => ({
    deadLinks: false, priceTracking: false, shopIcons: false, comparePrices: false,
    brokenIds: new Set<string>(), latestPrices: new Map(), offers: new Map(), setItemOffers: jest.fn(), ...extra,
  });
  const has = (tree: ReactTestRenderer, id: string) => tree.root.findAll((n) => n.props.testID === id).length > 0;
  const hasType = (tree: ReactTestRenderer, name: string) =>
    tree.root.findAll((n) => typeof n.type === 'function' && (n.type as { name?: string }).name === name).length > 0;

  it('shows nothing new with every flag off', () => {
    const tree = render(<ItemDetailModal item={item} {...props} insights={insights()} />);
    expect(allText(tree)).toContain('Open Link');
    expect(has(tree, 'item-link-broken')).toBe(false);
    expect(hasType(tree, 'WatchPriceRow')).toBe(false);
    expect(hasType(tree, 'WhereToBuyRow')).toBe(false);
  });

  it('offers the owner "Update link" for a broken link', () => {
    const onEdit = jest.fn();
    const tree = render(
      <ItemDetailModal item={item} {...props} isOwner onEdit={onEdit} insights={insights({ deadLinks: true, brokenIds: new Set(['item-1']) })} />
    );
    expect(allText(tree)).toContain("The shop's page wasn't found on our last two checks.");
    act(() => tree.root.find((n) => n.props.testID === 'update-link' && n.props.onPress).props.onPress());
    expect(onEdit).toHaveBeenCalledWith(item);
  });

  it('lets only people buying watch the price', () => {
    const on = insights({ priceTracking: true });
    expect(hasType(render(<ItemDetailModal item={item} {...props} insights={on} />), 'WatchPriceRow')).toBe(true);
    expect(hasType(render(<ItemDetailModal item={item} {...props} isOwner insights={on} />), 'WatchPriceRow')).toBe(false);
  });

  const cheaperOffers = new Map([[
    'item-1',
    { searchedAt: '2026-12-01', offers: [{ domain: 'target.com', url: 'https://target.com/p', title: 'x', price: 89, currency: 'USD' }] },
  ]]);

  it('tells people buying about a cheaper shop under the price', () => {
    const tree = render(<ItemDetailModal item={item} {...props} insights={insights({ comparePrices: true, offers: cheaperOffers })} />);
    expect(has(tree, 'item-cheaper')).toBe(true);
    expect(allText(tree).some((t) => t.startsWith('Cheaper at Target'))).toBe(true);
  });

  it('keeps the cheaper shop from the owner and from items someone else claimed', () => {
    const on = insights({ comparePrices: true, offers: cheaperOffers });
    expect(has(render(<ItemDetailModal item={item} {...props} isOwner insights={on} />), 'item-cheaper')).toBe(false);
    const taken = { ...item, claimStatus: { claimedBy: 'someone-else' } } as unknown as GiftItemUI;
    expect(has(render(<ItemDetailModal item={taken} {...props} insights={on} />), 'item-cheaper')).toBe(false);
  });

  it('names the shop and offers "See where it\'s sold" when those flags are on', () => {
    const tree = render(<ItemDetailModal item={item} {...props} insights={insights({ shopIcons: true, comparePrices: true })} />);
    expect(allText(tree)).toContain('Open on Example');
    expect(hasType(tree, 'WhereToBuyRow')).toBe(true);
  });
});
