import React from 'react';
import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { ListDetailScreen } from './ListDetailScreen';
import { GiftItemUI } from '../types/models';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('react-native-gesture-handler', () => {
  const { FlatList } = jest.requireActual('react-native');
  return { FlatList };
});
let mockUid = 'giver-1';
jest.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: mockUid } }) }));
let mockBroken = new Set<string>();
let mockDeadLinks = false;
jest.mock('../hooks/useItemInsights', () => ({
  useItemInsights: () => ({
    deadLinks: mockDeadLinks, priceTracking: false, shopIcons: false, comparePrices: false,
    brokenIds: mockBroken, latestPrices: new Map(), offers: new Map(), setItemOffers: jest.fn(),
  }),
}));
let mockItems: GiftItemUI[] = [];
jest.mock('../hooks/useListDetail', () => ({
  useListDetail: () => ({ items: mockItems, loading: false, handleToggleClaim: jest.fn() }),
}));
// Each row is just its name, so the order on screen is easy to read.
jest.mock('../components/lists/GiftItemRow', () => {
  const { Text: RNText } = jest.requireActual('react-native');
  return { GiftItemRow: ({ item }: { item: { name: string } }) => <RNText testID="row">{item.name}</RNText> };
});
jest.mock('../components/lists/ItemDetailModal', () => ({ ItemDetailModal: () => null }));
jest.mock('../components/modals/Confirmation', () => ({ ConfirmationModal: () => null }));
jest.mock('../components/common/MuteButton', () => ({ MuteButton: () => null }));
jest.mock('../theme/decor/ThemePattern', () => ({ ThemePattern: () => null }));
jest.mock('../services/ListService', () => ({ ListService: {} }));
jest.mock('../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
const { posthog } = jest.requireMock('../config/posthog');

const item = (name: string, extra: Partial<GiftItemUI> = {}): GiftItemUI => ({
  id: name, listId: 'list-1', name, substitutions: false, createdAt: null, claimStatus: null, ...extra,
});

const mounted: renderer.ReactTestRenderer[] = [];
afterEach(() => {
  // Unmount, so the list doesn't update after the test has finished.
  mounted.splice(0).forEach((tree) => act(() => tree.unmount()));
});

function render() {
  const navigation = { setOptions: jest.fn(), navigate: jest.fn(), goBack: jest.fn() };
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <ListDetailScreen
        route={{ key: 'k', name: 'ListDetail', params: { listId: 'list-1', ownerId: 'owner-1' } } as any}
        navigation={navigation as any}
      />
    );
  });
  mounted.push(tree);
  // Open the sort and filter panel, where there is one.
  const toggle = tree.root.findAll((n) => n.props.testID === 'list-tools-toggle' && n.props.onPress)[0];
  if (toggle) act(() => toggle.props.onPress());
  return tree;
}

const rows = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAll((n) => n.props.testID === 'row' && n.type === Text).map((n) => n.props.children);
const chip = (tree: renderer.ReactTestRenderer, testID: string) =>
  tree.root.find((n) => n.props.testID === testID && n.props.onPress);
/** Whether the chip with this test ID is announced as chosen. */
const checked = (tree: renderer.ReactTestRenderer, testID: string) =>
  tree.root.find((n) => n.props.testID === testID && n.props.accessibilityState).props.accessibilityState.checked;
const has = (tree: renderer.ReactTestRenderer, testID: string) =>
  tree.root.findAll((n) => n.props.testID === testID).length > 0;

const AsyncStorage = jest.requireMock('@react-native-async-storage/async-storage');
const flush = () => act(async () => { await Promise.resolve(); });

beforeEach(async () => {
  jest.clearAllMocks();
  mockUid = 'giver-1';
  mockBroken = new Set();
  mockDeadLinks = false;
  await AsyncStorage.clear();
});
const text = (tree: renderer.ReactTestRenderer, testID: string) => {
  const node = tree.root.find((n) => n.props.testID === testID && n.type === Text);
  return [node.props.children].flat().join('');
};

describe('ListDetailScreen sort and filter', () => {
  it('shows no controls when no item has a priority or tag', () => {
    mockItems = [item('Kite'), item('Bike')];
    const tree = render();
    expect(has(tree, 'list-tools-toggle')).toBe(false);
    expect(has(tree, 'sort-priority')).toBe(false);
    expect(has(tree, 'tag-filter-all')).toBe(false);
    expect(rows(tree)).toEqual(['Kite', 'Bike']);
  });

  it('sorts by priority on request, Must Have first and unset last', () => {
    mockItems = [
      item('Socks', { priority: 'low' }),
      item('Kite'),
      item('Bike', { priority: 'high' }),
      item('Book', { priority: 'medium' }),
    ];
    const tree = render();
    expect(rows(tree)).toEqual(['Socks', 'Kite', 'Bike', 'Book']);
    expect(has(tree, 'tag-filter-all')).toBe(false);

    act(() => chip(tree, 'sort-priority').props.onPress());
    expect(rows(tree)).toEqual(['Bike', 'Book', 'Socks', 'Kite']);
    expect(posthog.capture).toHaveBeenCalledWith('list_items_sorted', { sort: 'priority', is_owner: false });

    act(() => chip(tree, 'sort-added').props.onPress());
    expect(rows(tree)).toEqual(['Socks', 'Kite', 'Bike', 'Book']);
  });

  it('filters by a tag, and tapping it again shows everything', () => {
    mockItems = [
      item('Kite', { tags: ['Outdoors'] }),
      item('Novel', { tags: ['Books'] }),
      item('Tent', { tags: ['outdoors', 'Camping'] }),
    ];
    const tree = render();
    expect(has(tree, 'sort-priority')).toBe(false);

    act(() => chip(tree, 'tag-filter-Outdoors').props.onPress());
    expect(rows(tree)).toEqual(['Kite', 'Tent']); // case doesn't matter
    expect(checked(tree, 'tag-filter-Outdoors')).toBe(true);
    // Custom tags aren't sent to analytics, only whether it was a preset.
    expect(posthog.capture).toHaveBeenCalledWith('list_items_filtered', { preset_tag: true, is_owner: false });

    act(() => chip(tree, 'tag-filter-Outdoors').props.onPress());
    expect(rows(tree)).toEqual(['Kite', 'Novel', 'Tent']);

    act(() => chip(tree, 'tag-filter-Camping').props.onPress());
    act(() => chip(tree, 'tag-filter-all').props.onPress());
    expect(rows(tree)).toEqual(['Kite', 'Novel', 'Tent']);
  });

  it('stops filtering once no item has the chosen tag', () => {
    mockItems = [item('Kite', { tags: ['Outdoors'] }), item('Novel', { tags: ['Books'] })];
    const tree = render();
    act(() => chip(tree, 'tag-filter-Books').props.onPress());
    expect(rows(tree)).toEqual(['Novel']);

    // The owner takes the tag off: the list shows everything again.
    mockItems = [item('Kite', { tags: ['Outdoors'] }), item('Novel')];
    act(() => tree.update(
      <ListDetailScreen
        route={{ key: 'k', name: 'ListDetail', params: { listId: 'list-1', ownerId: 'owner-1' } } as any}
        navigation={{ setOptions: jest.fn(), navigate: jest.fn(), goBack: jest.fn() } as any}
      />
    ));
    expect(rows(tree)).toEqual(['Kite', 'Novel']);
    expect(checked(tree, 'tag-filter-all')).toBe(true);
  });
});

describe('ListDetailScreen count, search and price sort', () => {
  it('shows how many items are shown out of the total', () => {
    mockItems = [item('Kite'), item('Bike'), item('Book')];
    const tree = render();
    expect(text(tree, 'item-count')).toBe('3 items');

    act(() => tree.root.find((n) => n.props.testID === 'item-search' && n.props.onChangeText).props.onChangeText('b'));
    expect(rows(tree)).toEqual(['Bike', 'Book']);
    expect(text(tree, 'item-count')).toBe('2 of 3 items');

    act(() => tree.root.find((n) => n.props.testID === 'item-search' && n.props.onChangeText).props.onChangeText('zzz'));
    expect(rows(tree)).toEqual([]);
    act(() => chip(tree, 'show-all-items').props.onPress());
    expect(rows(tree)).toEqual(['Kite', 'Bike', 'Book']);
  });

  it('sorts by price, flipping on a second tap, with unpriced items last', () => {
    mockItems = [item('Kite', { price: 20 }), item('Card'), item('Bike', { price: 200 }), item('Book', { price: 12 })];
    const tree = render();
    act(() => chip(tree, 'sort-price').props.onPress());
    expect(rows(tree)).toEqual(['Book', 'Kite', 'Bike', 'Card']);
    expect(posthog.capture).toHaveBeenLastCalledWith('list_items_sorted', { sort: 'price', direction: 'low', is_owner: false });

    act(() => chip(tree, 'sort-price').props.onPress());
    expect(rows(tree)).toEqual(['Bike', 'Kite', 'Book', 'Card']);
    expect(posthog.capture).toHaveBeenLastCalledWith('list_items_sorted', { sort: 'price', direction: 'high', is_owner: false });
  });

  it('offers Unclaimed to people buying once something is claimed', () => {
    mockItems = [item('Kite'), item('Bike', { claimStatus: { claimedBy: 'someone' } as any })];
    const tree = render();
    act(() => chip(tree, 'filter-unclaimed').props.onPress());
    expect(rows(tree)).toEqual(['Kite']);
    expect(posthog.capture).toHaveBeenCalledWith('list_items_filtered', { filter: 'unclaimed', is_owner: false });
  });

  it('never offers Unclaimed to the owner', () => {
    mockUid = 'owner-1';
    mockItems = [item('Kite'), item('Bike')];
    const tree = render();
    expect(has(tree, 'filter-unclaimed')).toBe(false);
    expect(text(tree, 'item-count')).toBe('Your list · 2 items');
  });
});

describe('ListDetailScreen broken links banner', () => {
  beforeEach(() => {
    mockUid = 'owner-1';
    mockDeadLinks = true;
    mockBroken = new Set(['Bike']);
    mockItems = [item('Kite', { url: 'https://a.com/k' }), item('Bike', { url: 'https://b.com/b' })];
  });

  it('lets the owner review just the broken items', async () => {
    const tree = render();
    await flush();
    expect(has(tree, 'broken-links-banner')).toBe(true);
    act(() => chip(tree, 'broken-links-review').props.onPress());
    expect(rows(tree)).toEqual(['Bike']);
    expect(checked(tree, 'filter-broken')).toBe(true);
    expect(has(tree, 'broken-links-banner')).toBe(false);
  });

  it('stays closed until another link breaks', async () => {
    const tree = render();
    await flush();
    await act(async () => chip(tree, 'broken-links-close').props.onPress());
    expect(has(tree, 'broken-links-banner')).toBe(false);
    expect(await AsyncStorage.getItem('brokenLinksBanner:list-1')).toBe('Bike');

    const again = render();
    await flush();
    expect(has(again, 'broken-links-banner')).toBe(false);

    mockBroken = new Set(['Bike', 'Kite']);
    const more = render();
    await flush();
    expect(has(more, 'broken-links-banner')).toBe(true);
  });

  it('is never shown to people buying', async () => {
    mockUid = 'giver-1';
    const tree = render();
    await flush();
    expect(has(tree, 'broken-links-banner')).toBe(false);
    expect(has(tree, 'filter-broken')).toBe(false);
  });
});

describe('ListDetailScreen sort and filter panel', () => {
  it('starts closed, shows how many choices are on, and Clear resets them', () => {
    mockItems = [item('Kite', { price: 20, tags: ['Outdoors'] }), item('Bike', { price: 200 })];
    const tree = render(); // opens the panel
    act(() => chip(tree, 'sort-price').props.onPress());
    act(() => chip(tree, 'tag-filter-Outdoors').props.onPress());
    act(() => chip(tree, 'list-tools-toggle').props.onPress()); // close it
    expect(has(tree, 'list-tools-panel')).toBe(false);
    expect(chip(tree, 'list-tools-toggle').props.accessibilityLabel).toBe('Sort and filter, 2 on');
    expect(rows(tree)).toEqual(['Kite']);

    act(() => chip(tree, 'clear-filters').props.onPress());
    expect(rows(tree)).toEqual(['Kite', 'Bike']);
  });
});
