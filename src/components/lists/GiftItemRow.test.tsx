import React from 'react';
import { Text } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { GiftItemRow, DESCRIPTION_LINES } from './GiftItemRow';
import { GiftItem } from '../../types/models';
import type { ItemInsights } from '../../hooks/useItemInsights';

const noInsights: ItemInsights = {
  deadLinks: false, priceTracking: false, shopIcons: false, comparePrices: false,
  brokenIds: new Set(), latestPrices: new Map(), offers: new Map(), setItemOffers: jest.fn(),
};

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('react-native-gesture-handler', () => {
  const { View } = jest.requireActual('react-native');
  return { Swipeable: View };
});
jest.mock('../../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
jest.mock('../common/RetailerIcon', () => ({ RetailerIcon: () => null }));
const { posthog } = jest.requireMock('../../config/posthog');

const baseItem: GiftItem = {
  id: 'item-1',
  listId: 'list-1',
  name: 'Headphones',
  description: 'Over-ear, noise cancelling',
  price: 99,
  substitutions: false,
  createdAt: null,
};

function render(item: Partial<GiftItem> = {}, isOwner = false, insights?: Partial<ItemInsights>, claimedBy = '') {
  const full = { ...baseItem, ...item };
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      <GiftItemRow
        {...full}
        item={full}
        claim={{ itemId: full.id, claimedBy, listOwnerId: 'owner-1', claimedAt: null }}
        onPress={jest.fn()}
        onDelete={jest.fn()}
        currentUserId="giver-1"
        isOwner={isOwner}
        onToggleClaim={jest.fn()}
        insights={insights ? { ...noInsights, ...insights } : undefined}
      />
    );
  });
  return tree;
}

const texts = (tree: ReactTestRenderer) =>
  tree.root.findAllByType(Text).map((node) => [node.props.children].flat().join(''));
const byTestID = (tree: ReactTestRenderer, id: string) =>
  tree.root.findAll((n) => n.props.testID === id && typeof n.type !== 'string');

/** Reports `lines` lines for the hidden full-length copy of the description. */
function layOutDescription(tree: ReactTestRenderer, lines: number) {
  const measure = tree.root.find((n) => n.props.testID === 'item-description-measure' && n.props.onTextLayout);
  act(() => measure.props.onTextLayout({ nativeEvent: { lines: new Array(lines).fill({}) } }));
}

describe('GiftItemRow', () => {
  beforeEach(() => jest.clearAllMocks());

  it('says when the item was added', () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 11, 16, 12));
    const tree = render({ createdAt: new Date(2026, 11, 13, 12).toISOString() });
    expect(texts(tree)).toContain('Added 3 days ago');
    jest.useRealTimers();
  });

  it('shows no added label when the time is missing', () => {
    const tree = render({ createdAt: null });
    expect(texts(tree).some((t) => t.startsWith('Added'))).toBe(false);
  });

  it('offers no "Read more" when the description fits', () => {
    const tree = render();
    layOutDescription(tree, DESCRIPTION_LINES);
    expect(byTestID(tree, 'item-description-toggle')).toHaveLength(0);
  });

  it('offers "Read more" when the description runs past the line limit, and toggles it', () => {
    const tree = render();
    const description = () => tree.root.find((n) => n.props.testID === 'item-description' && n.props.numberOfLines !== null);
    expect(description().props.numberOfLines).toBe(DESCRIPTION_LINES);

    layOutDescription(tree, DESCRIPTION_LINES + 2);
    expect(texts(tree)).toContain('Read more');
    // The measuring copy is gone once measured.
    expect(byTestID(tree, 'item-description-measure')).toHaveLength(0);

    act(() => byTestID(tree, 'item-description-toggle')[0].props.onPress());
    expect(description().props.numberOfLines).toBeUndefined();
    expect(texts(tree)).toContain('Show less');
    expect(posthog.capture).toHaveBeenCalledWith('item_description_expanded', { is_owner: false });

    act(() => byTestID(tree, 'item-description-toggle')[0].props.onPress());
    expect(description().props.numberOfLines).toBe(DESCRIPTION_LINES);
  });

  it('measures again when the description changes', () => {
    const props = (description: string) => {
      const full = { ...baseItem, description };
      return {
        ...full, item: full, claim: { itemId: full.id, claimedBy: '', listOwnerId: 'owner-1', claimedAt: null },
        onPress: jest.fn(), onDelete: jest.fn(), currentUserId: 'giver-1', isOwner: false, onToggleClaim: jest.fn(),
      };
    };
    let tree!: ReactTestRenderer;
    act(() => { tree = create(<GiftItemRow {...props('Long text')} />); });
    layOutDescription(tree, DESCRIPTION_LINES + 1);
    expect(texts(tree)).toContain('Read more');

    act(() => tree.update(<GiftItemRow {...props('Short')} />));
    layOutDescription(tree, 1);
    expect(byTestID(tree, 'item-description-toggle')).toHaveLength(0);
  });

  it('hides the measuring copy from screen readers', () => {
    const tree = render();
    const measure = tree.root.find((n) => n.props.testID === 'item-description-measure' && n.props.onTextLayout);
    expect(measure.props.accessibilityElementsHidden).toBe(true);
    expect(measure.props.importantForAccessibility).toBe('no-hide-descendants');
  });

  it('shows the priority label to givers and the owner alike', () => {
    expect(texts(render({ priority: 'high' }))).toContain('Must Have');
    expect(texts(render({ priority: 'low' }, true))).toContain('Nice to Have');
    const none = texts(render({ priority: null }));
    expect(none).not.toContain('Must Have');
    expect(none).not.toContain('Would Love');
  });

  it('shows the first two tags and counts the rest', () => {
    const tree = render({ tags: ['Tech', 'Music', 'Gaming', 'Travel'] });
    const shown = texts(tree);
    expect(shown).toEqual(expect.arrayContaining(['Tech', 'Music', '+2']));
    expect(shown).not.toContain('Gaming');
  });
});

describe('GiftItemRow insights', () => {
  const url = 'https://www.walmart.com/ip/1';

  it('keeps the plain link with every flag off', () => {
    expect(texts(render({ url }, false, {}))).toContain('View Link');
  });

  it('names the shop when shop icons are on', () => {
    expect(texts(render({ url }, false, { shopIcons: true }))).toContain('View on Walmart');
  });

  it('says the link may not work, ahead of the shop name', () => {
    const tree = render({ url }, true, { deadLinks: true, shopIcons: true, brokenIds: new Set(['item-1']) });
    expect(texts(tree)).toContain('Link may not work');
    expect(texts(tree)).not.toContain('View on Walmart');
  });

  it('shows a lower tracked price with the old one struck through', () => {
    const latestPrices = new Map([['item-1', { price: 79.5, currency: 'USD', checkedAt: '2026-12-01' }]]);
    const tree = render({ url }, false, { priceTracking: true, latestPrices });
    expect(texts(tree)).toEqual(expect.arrayContaining(['$79.50', '$99.00']));
    expect(byTestID(tree, 'row-price-drop').length).toBeGreaterThan(0);

    const higher = new Map([['item-1', { price: 120, currency: 'USD', checkedAt: '2026-12-01' }]]);
    expect(byTestID(render({ url }, false, { priceTracking: true, latestPrices: higher }), 'row-price-drop')).toHaveLength(0);
  });

  it('tells people buying about a cheaper shop, not the owner or once claimed', () => {
    const offers = new Map([[
      'item-1',
      { searchedAt: '2026-12-01', offers: [{ domain: 'target.com', url: 'https://target.com/p', title: 'x', price: 89, currency: 'USD' }] },
    ]]);
    const giver = render({ url }, false, { comparePrices: true, offers });
    expect(byTestID(giver, 'row-cheaper')).toHaveLength(1);
    expect(texts(giver)).toEqual(expect.arrayContaining([expect.stringContaining('Cheaper at Target'), '$89.00']));
    expect(byTestID(render({ url }, true, { comparePrices: true, offers }), 'row-cheaper')).toHaveLength(0);
    expect(byTestID(render({ url }, false, { comparePrices: true, offers }, 'someone-else'), 'row-cheaper')).toHaveLength(0);
  });
});
