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
jest.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'giver-1' } }) }));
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

beforeEach(() => jest.clearAllMocks());

describe('ListDetailScreen sort and filter', () => {
  it('shows no controls when no item has a priority or tag', () => {
    mockItems = [item('Kite'), item('Bike')];
    const tree = render();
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
