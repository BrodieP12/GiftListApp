import React from 'react';
import { Alert, ActivityIndicator } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { ItemFormScreen, changedFields } from './ItemFormScreen';
import { ListService } from '../services/ListService';
import { RetailerService } from '../services/RetailerService';

jest.mock('../services/ListService', () => ({
  ListService: {
    getItem: jest.fn(),
    getList: jest.fn().mockResolvedValue(null),
    updateItem: jest.fn().mockResolvedValue(undefined),
    addItem: jest.fn().mockResolvedValue(undefined),
  },
}));
jest.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'owner-1' } }) }));
jest.mock('../services/RetailerService', () => ({ RetailerService: { fetchItemMetadata: jest.fn() } }));
jest.mock('../services/ImageUploadService', () => ({
  ImageUploadService: { uploadItemImage: jest.fn() },
  ImageUploadError: class extends Error {},
}));
jest.mock('../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock('../components/modals/ProductMatchModal', () => ({ ProductMatchModal: () => null }));
jest.mock('react-native-keyboard-aware-scroll-view', () => {
  const { View } = jest.requireActual('react-native');
  return { KeyboardAwareScrollView: View };
});

const mockGetItem = ListService.getItem as jest.Mock;
const mockUpdateItem = ListService.updateItem as jest.Mock;
const mockAddItem = ListService.addItem as jest.Mock;
const mockFetchMetadata = RetailerService.fetchItemMetadata as jest.Mock;

const existingItem = {
  id: 'item-1', listId: 'list-1', name: 'Bike', description: 'Red', price: 120,
  imageUri: 'https://cdn.example/bike.jpg', url: 'https://shop.example/bike',
  substitutions: false, createdAt: '2026-12-01T00:00:00Z', updatedAt: null,
};

/** Renders the form for the given route and returns the tree and navigation mock. */
async function renderForm(routeName: 'AddItem' | 'EditItem', params: Record<string, string>) {
  const navigation = { goBack: jest.fn(), addListener: jest.fn(() => jest.fn()), dispatch: jest.fn() };
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <ItemFormScreen route={{ key: 'k', name: routeName, params } as any} navigation={navigation as any} />
    );
  });
  return { tree, navigation };
}

/** The text input with this placeholder. */
const input = (tree: renderer.ReactTestRenderer, placeholder: string) =>
  tree.root.find(n => n.props.placeholder === placeholder && n.props.onChangeText);

/** Presses the button whose label is `label`. */
async function press(tree: renderer.ReactTestRenderer, label: string) {
  let node = tree.root.find(n => n.props.children === label);
  while (!node.props.onPress) node = node.parent!;
  await act(async () => { await node.props.onPress(); });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

describe('editing an item', () => {
  beforeEach(() => mockGetItem.mockResolvedValue(existingItem));

  it('fills the form and saves only the fields that changed', async () => {
    const { tree, navigation } = await renderForm('EditItem', { listId: 'list-1', itemId: 'item-1' });
    expect(input(tree, 'e.g. Lego Star Wars Set').props.value).toBe('Bike');
    expect(input(tree, '0.00').props.value).toBe('120.00');

    act(() => input(tree, 'e.g. Lego Star Wars Set').props.onChangeText('Blue bike'));
    act(() => input(tree, '0.00').props.onChangeText('99.5'));
    await press(tree, 'Save Changes');

    expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { name: 'Blue bike', price: 99.5 });
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('closes without writing when nothing changed', async () => {
    const { tree, navigation } = await renderForm('EditItem', { listId: 'list-1', itemId: 'item-1' });
    await press(tree, 'Save Changes');
    expect(mockUpdateItem).not.toHaveBeenCalled();
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('stops on an invalid price or link', async () => {
    const { tree, navigation } = await renderForm('EditItem', { listId: 'list-1', itemId: 'item-1' });
    act(() => input(tree, '0.00').props.onChangeText('twelve'));
    await press(tree, 'Save Changes');
    act(() => input(tree, '0.00').props.onChangeText('12'));
    act(() => input(tree, 'https://...').props.onChangeText('javascript:alert(1)'));
    await press(tree, 'Save Changes');

    expect(Alert.alert).toHaveBeenCalledWith('Check the Price', expect.any(String));
    expect(Alert.alert).toHaveBeenCalledWith('Check the Link', expect.any(String));
    expect(mockUpdateItem).not.toHaveBeenCalled();
    expect(navigation.goBack).not.toHaveBeenCalled();
  });

  it('can remove the photo', async () => {
    const { tree } = await renderForm('EditItem', { listId: 'list-1', itemId: 'item-1' });
    await press(tree, 'Remove photo');
    await press(tree, 'Save Changes');
    expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { imageUri: null });
  });

  it('goes back when the item no longer exists', async () => {
    mockGetItem.mockResolvedValue(null);
    await renderForm('EditItem', { listId: 'list-1', itemId: 'gone' });
    expect(Alert.alert).toHaveBeenCalledWith('Item Not Found', expect.any(String), expect.any(Array));
  });
});

describe('adding an item', () => {
  it('saves the substitutions choice and a blank price as no price', async () => {
    const { tree, navigation } = await renderForm('AddItem', { listId: 'list-1' });
    act(() => input(tree, 'e.g. Lego Star Wars Set').props.onChangeText('  Kite '));
    act(() => tree.root.find(n => n.props.onValueChange && n.props.value === false).props.onValueChange(true));
    await press(tree, 'Save Item');

    expect(mockGetItem).not.toHaveBeenCalled();
    expect(mockAddItem).toHaveBeenCalledWith('list-1', 'owner-1', {
      name: 'Kite', price: null, description: '', url: null, substitutions: true, imageUri: null,
    });
    expect(navigation.goBack).toHaveBeenCalled();
  });
});

describe('filling in details from a link', () => {
  const LINK_BUTTON = 'Fill In Details From Link';
  const hasText = (tree: renderer.ReactTestRenderer, text: string) =>
    tree.root.findAll(n => n.props.children === text).length > 0;

  it('shows the button only once a link is typed, with a spinner while it reads the page', async () => {
    let resolveMetadata!: (data: object) => void;
    mockFetchMetadata.mockReturnValue(new Promise(r => { resolveMetadata = r; }));
    const { tree } = await renderForm('AddItem', { listId: 'list-1' });
    expect(hasText(tree, LINK_BUTTON)).toBe(false);

    act(() => input(tree, 'https://...').props.onChangeText('comfrt.com/products/blanket?variant=2'));
    let button = tree.root.find(n => n.props.children === LINK_BUTTON);
    while (!button.props.onPress) button = button.parent!;
    let pressing!: Promise<void>;
    act(() => { pressing = button.props.onPress(); });

    expect(mockFetchMetadata).toHaveBeenCalledWith('https://comfrt.com/products/blanket?variant=2');
    expect(hasText(tree, 'Reading link...')).toBe(true);
    expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(1);

    await act(async () => {
      resolveMetadata({ title: 'Blanket (Color: Lavender)', price: 159, description: 'Soft' });
      await pressing;
    });
    expect(hasText(tree, LINK_BUTTON)).toBe(true);
    expect(input(tree, 'e.g. Lego Star Wars Set').props.value).toBe('Blanket (Color: Lavender)');
    expect(input(tree, '0.00').props.value).toBe('159.00');
  });

  it('keeps what the user already typed and says so when the page could not be read', async () => {
    mockFetchMetadata.mockResolvedValueOnce({ title: 'From page', price: 10, description: 'Page text' });
    const { tree } = await renderForm('AddItem', { listId: 'list-1' });
    act(() => input(tree, 'e.g. Lego Star Wars Set').props.onChangeText('My name'));
    act(() => input(tree, 'https://...').props.onChangeText('https://shop.example/p'));
    await press(tree, LINK_BUTTON);
    expect(input(tree, 'e.g. Lego Star Wars Set').props.value).toBe('My name');
    expect(input(tree, '0.00').props.value).toBe('10.00');

    mockFetchMetadata.mockResolvedValueOnce({});
    await press(tree, LINK_BUTTON);
    expect(Alert.alert).toHaveBeenCalledWith('Could Not Read Link', expect.any(String));
  });
});

describe('changedFields', () => {
  it('treats an unchanged price and a saved-again link as unchanged', () => {
    const initial = {
      name: 'Bike', price: '120.00', description: '', url: 'https://shop.example/bike',
      substitutions: false, imageUri: null,
    };
    expect(changedFields({
      name: 'Bike', price: 120, description: '', url: 'https://shop.example/bike',
      substitutions: true, imageUri: null,
    }, initial)).toEqual({ substitutions: true });
  });
});
