import React from 'react';
import { Alert, ActivityIndicator } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { ItemFormScreen, changedFields, descriptionLimit } from './ItemFormScreen';
import { ListService } from '../services/ListService';
import { RetailerService } from '../services/RetailerService';
import { UserService } from '../services/UserService';
import { ImageUploadService } from '../services/ImageUploadService';
import * as ImagePicker from 'expo-image-picker';

jest.mock('../services/ListService', () => ({
  ListService: {
    getItem: jest.fn(),
    getList: jest.fn().mockResolvedValue(null),
    updateItem: jest.fn().mockResolvedValue(undefined),
    addItem: jest.fn().mockResolvedValue(undefined),
    getMyTags: jest.fn().mockResolvedValue([]),
  },
}));
let mockAccountAutoRefine: boolean | null = null;
let mockIsPremium = false;
const mockUpdateAutoRefineInMemory = jest.fn();
jest.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { uid: 'owner-1', autoRefineDetails: mockAccountAutoRefine, isPremium: mockIsPremium },
    updateAutoRefineDetails: mockUpdateAutoRefineInMemory,
  }),
}));
const mockPhotoUploads = { profilePhoto: true, itemPhotos: true, listCovers: true };
jest.mock('../hooks/usePhotoUploads', () => ({ usePhotoUploads: () => mockPhotoUploads }));
jest.mock('../services/SearchAllowanceService', () => ({
  ...jest.requireActual('../services/SearchAllowanceService'),
  SearchAllowanceService: { getAllowance: jest.fn(async () => null) },
}));
jest.mock('../services/RetailerService', () => ({
  RetailerService: { fetchItemMetadata: jest.fn(), refineItemDetails: jest.fn() },
}));
jest.mock('../services/UserService', () => ({
  UserService: { updateAutoRefineDetails: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('../services/ImageUploadService', () => ({
  ImageUploadService: { uploadItemImage: jest.fn(), uploadItemImageFromUrl: jest.fn() },
  ImageUploadError: class extends Error {
    reason: string;
    constructor(message: string, reason: string) { super(message); this.reason = reason; }
  },
  isStoredItemImage: (uri: string) => uri.includes('/storage/v1/object/public/item-images/'),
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
const mockRefine = RetailerService.refineItemDetails as jest.Mock;
const mockSaveAutoRefine = UserService.updateAutoRefineDetails as jest.Mock;
const mockGetList = ListService.getList as jest.Mock;

/** A photo already stored in the item-images bucket. */
const stored = (name: string) => `https://proj.supabase.co/storage/v1/object/public/item-images/owner-1/${name}.jpg`;

const existingItem = {
  id: 'item-1', listId: 'list-1', name: 'Bike', description: 'Red', price: 120,
  imageUri: stored('bike'), imageUris: [stored('bike'), stored('bike-side')], url: 'https://shop.example/bike',
  substitutions: false, createdAt: '2026-12-01T00:00:00Z', updatedAt: null,
};
const mockUploadLocal = ImageUploadService.uploadItemImage as jest.Mock;
const mockUploadFromUrl = ImageUploadService.uploadItemImageFromUrl as jest.Mock;
const mockPicker = ImagePicker.launchImageLibraryAsync as jest.Mock;

const mounted: renderer.ReactTestRenderer[] = [];
afterEach(() => {
  // Unmount, so nothing on the form updates after the test has finished.
  mounted.splice(0).forEach((tree) => {
    try {
      act(() => tree.unmount());
    } catch {
      // Already unmounted by the test.
    }
  });
});

/** Renders the form for the given route and returns the tree and navigation mock. */
async function renderForm(routeName: 'AddItem' | 'EditItem', params: Record<string, unknown>) {
  const navigation = { goBack: jest.fn(), addListener: jest.fn(() => jest.fn()), dispatch: jest.fn() };
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <ItemFormScreen route={{ key: 'k', name: routeName, params } as any} navigation={navigation as any} />
    );
  });
  mounted.push(tree);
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
  mockAccountAutoRefine = null;
  mockIsPremium = false;
  mockPhotoUploads.itemPhotos = true;
  mockGetList.mockResolvedValue(null);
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

  it('can remove a photo, and saves the photos without uploading stored ones again', async () => {
    const { tree } = await renderForm('EditItem', { listId: 'list-1', itemId: 'item-1' });
    await press(tree, 'Remove');
    await press(tree, 'Save Changes');
    expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { imageUris: [stored('bike-side')] });
    expect(mockUploadLocal).not.toHaveBeenCalled();
    expect(mockUploadFromUrl).not.toHaveBeenCalled();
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
      name: 'Kite', price: null, description: '', url: null, substitutions: true, imageUris: [],
      priority: null, tags: [],
    });
    expect(navigation.goBack).toHaveBeenCalled();
  });
});

describe('priority and tags', () => {
  /** Presses the chip with this test ID. */
  const pressChip = (tree: renderer.ReactTestRenderer, testID: string) =>
    act(() => tree.root.find(n => n.props.testID === testID && n.props.onPress).props.onPress());
  const chipChecked = (tree: renderer.ReactTestRenderer, testID: string) =>
    tree.root.find(n => n.props.testID === testID && n.props.onPress).props.accessibilityState.checked;

  it('saves a new item with its priority, preset tags and a typed tag', async () => {
    const { posthog } = jest.requireMock('../config/posthog');
    const { tree } = await renderForm('AddItem', { listId: 'list-1' });
    act(() => input(tree, 'e.g. Lego Star Wars Set').props.onChangeText('Kite'));
    pressChip(tree, 'priority-high');
    pressChip(tree, 'tag-Outdoors');
    pressChip(tree, 'tag-Toys');
    pressChip(tree, 'tag-Toys'); // and off again
    act(() => input(tree, 'Add your own tag').props.onChangeText('  beach   days '));
    act(() => input(tree, 'Add your own tag').props.onSubmitEditing());
    expect(input(tree, 'Add your own tag').props.value).toBe('');
    // The typed tag is shown as a chip, chosen.
    expect(chipChecked(tree, 'tag-beach days')).toBe(true);

    await press(tree, 'Save Item');
    expect(mockAddItem).toHaveBeenCalledWith('list-1', 'owner-1', expect.objectContaining({
      priority: 'high', tags: ['Outdoors', 'beach days'],
    }));
    // What people type in tags isn't sent to analytics, only how many.
    expect(posthog.capture).toHaveBeenCalledWith('item_created', expect.objectContaining({
      priority: 'high', tag_count: 2, custom_tag_count: 1,
    }));
  });

  it('clears the priority when the chosen one is tapped again', async () => {
    const { tree } = await renderForm('AddItem', { listId: 'list-1' });
    pressChip(tree, 'priority-medium');
    expect(chipChecked(tree, 'priority-medium')).toBe(true);
    pressChip(tree, 'priority-low');
    expect(chipChecked(tree, 'priority-medium')).toBe(false);
    pressChip(tree, 'priority-low');
    expect(chipChecked(tree, 'priority-low')).toBe(false);
  });

  it('stops at 10 tags', async () => {
    const { tree } = await renderForm('AddItem', { listId: 'list-1' });
    ['Tech', 'Clothing', 'Books', 'Games', 'Toys', 'Home', 'Kitchen', 'Beauty', 'Sports', 'Outdoors']
      .forEach(tag => pressChip(tree, `tag-${tag}`));
    const music = tree.root.find(n => n.props.testID === 'tag-Music' && n.props.onPress);
    expect(music.props.disabled).toBe(true);
    act(() => input(tree, 'Add your own tag').props.onChangeText('Socks'));
    act(() => input(tree, 'Add your own tag').props.onSubmitEditing());
    expect(Alert.alert).toHaveBeenCalledWith('Tag Limit', expect.stringContaining('10'));
    expect(tree.root.findAll(n => n.props.testID === 'tag-Socks')).toHaveLength(0);
  });

  it('offers tags the user made on other items, so they needn\'t type them again', async () => {
    (ListService.getMyTags as jest.Mock).mockResolvedValueOnce(['Beach Days', 'Books']);
    const { tree } = await renderForm('AddItem', { listId: 'list-1' });
    expect(ListService.getMyTags).toHaveBeenCalledWith('owner-1');
    // Shown once each: "Books" is already a preset.
    const chips = (id: string) => tree.root.findAll(n => n.props.testID === id && n.props.onPress).length;
    expect(chips('tag-Books')).toBe(chips('tag-Tech'));
    pressChip(tree, 'tag-Beach Days');
    expect(chipChecked(tree, 'tag-Beach Days')).toBe(true);
  });

  it('shows an item\'s priority and tags when editing, and saves only what changed', async () => {
    mockGetItem.mockResolvedValue({ ...existingItem, priority: 'low', tags: ['Sports', 'Signed'] });
    const { tree } = await renderForm('EditItem', { listId: 'list-1', itemId: 'item-1' });
    expect(chipChecked(tree, 'priority-low')).toBe(true);
    expect(chipChecked(tree, 'tag-Sports')).toBe(true);
    expect(chipChecked(tree, 'tag-Signed')).toBe(true);

    pressChip(tree, 'priority-high');
    pressChip(tree, 'tag-Signed');
    await press(tree, 'Save Changes');
    expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { priority: 'high', tags: ['Sports'] });
  });
});

describe('name and description casing', () => {
  it('suggests a capital at the start of each sentence without changing what was typed', async () => {
    const { tree } = await renderForm('AddItem', { listId: 'list-1' });
    expect(input(tree, 'e.g. Lego Star Wars Set').props.autoCapitalize).toBe('sentences');
    expect(input(tree, 'Size, color, or specific details').props.autoCapitalize).toBe('sentences');

    act(() => input(tree, 'e.g. Lego Star Wars Set').props.onChangeText('iPhone case'));
    expect(input(tree, 'e.g. Lego Star Wars Set').props.value).toBe('iPhone case');
  });
});

describe('description character count', () => {
  const DESCRIPTION = 'Size, color, or specific details';
  const counter = (tree: renderer.ReactTestRenderer) =>
    tree.root.find(n => typeof n.props.accessibilityLabel === 'string'
      && n.props.accessibilityLabel.endsWith('characters used') && typeof n.type !== 'string');

  it('allows 500 characters on a free account and counts as you type', async () => {
    const { tree } = await renderForm('AddItem', { listId: 'list-1' });
    expect(input(tree, DESCRIPTION).props.maxLength).toBe(500);
    expect(counter(tree).props.accessibilityLabel).toBe('0 of 500 characters used');

    act(() => input(tree, DESCRIPTION).props.onChangeText('Size M'));
    expect(counter(tree).props.accessibilityLabel).toBe('6 of 500 characters used');
    expect(counter(tree).props.children).toEqual(['6', ' / ', '500']);
  });

  it('allows 5,000 characters on a premium account', async () => {
    mockIsPremium = true;
    const { tree } = await renderForm('AddItem', { listId: 'list-1' });
    expect(input(tree, DESCRIPTION).props.maxLength).toBe(5000);
    expect(counter(tree).props.children).toEqual(['0', ' / ', '5,000']);
  });

  it('cuts a description filled in from a link to the free limit', async () => {
    mockFetchMetadata.mockResolvedValueOnce({ title: 'Blanket', description: 'x'.repeat(800) });
    const { tree } = await renderForm('AddItem', { listId: 'list-1' });
    act(() => input(tree, 'https://...').props.onChangeText('https://shop.example/p'));
    await press(tree, 'Fill In Details From Link');
    expect(input(tree, DESCRIPTION).props.value).toHaveLength(500);
  });

  it('lets an item keep a longer description it was saved with', async () => {
    mockGetItem.mockResolvedValue({ ...existingItem, description: 'y'.repeat(700) });
    const { tree } = await renderForm('EditItem', { listId: 'list-1', itemId: 'item-1' });
    expect(input(tree, DESCRIPTION).props.value).toHaveLength(700);
    expect(input(tree, DESCRIPTION).props.maxLength).toBe(700);
  });

  it('works out the limit from the plan, never past the database limit', () => {
    expect(descriptionLimit(false)).toBe(500);
    expect(descriptionLimit(true)).toBe(5000);
    expect(descriptionLimit(false, 700)).toBe(700);
    expect(descriptionLimit(false, 9000)).toBe(5000);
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

describe('Refine', () => {
  const NAME = 'e.g. Lego Star Wars Set';
  const DESCRIPTION = 'Size, color, or specific details';
  const scraped = { name: 'Dreamer Blanket | Comfrt | SALE', description: 'Free shipping! A soft blanket.' };
  const refined = { name: 'Dreamer Blanket', description: 'A soft blanket.' };
  const hasText = (tree: renderer.ReactTestRenderer, text: string) =>
    tree.root.findAll(n => n.props.children === text).length > 0;

  /** The add form with a link, name and description typed in. */
  async function formWithDetails() {
    const view = await renderForm('AddItem', { listId: 'list-1' });
    act(() => input(view.tree, 'https://...').props.onChangeText('https://comfrt.com/products/b'));
    act(() => input(view.tree, NAME).props.onChangeText(scraped.name));
    act(() => input(view.tree, DESCRIPTION).props.onChangeText(scraped.description));
    return view;
  }

  it('shows Refine only once there is a link and details to refine', async () => {
    const { tree } = await renderForm('AddItem', { listId: 'list-1' });
    expect(hasText(tree, 'Refine')).toBe(false);
    act(() => input(tree, 'https://...').props.onChangeText('https://comfrt.com/products/b'));
    expect(hasText(tree, 'Refine')).toBe(false);
    act(() => input(tree, NAME).props.onChangeText('Blanket'));
    expect(hasText(tree, 'Refine')).toBe(true);
  });

  it('shows a spinner, then offers the result in a card without replacing anything', async () => {
    let resolveRefine!: (value: object) => void;
    mockRefine.mockReturnValue(new Promise(r => { resolveRefine = r; }));
    const { tree } = await formWithDetails();

    let refineLink = tree.root.find(n => n.props.children === 'Refine');
    while (!refineLink.props.onPress) refineLink = refineLink.parent!;
    let pressing!: Promise<void>;
    act(() => { pressing = refineLink.props.onPress(); });
    expect(mockRefine).toHaveBeenCalledWith(scraped, 'https://comfrt.com/products/b');
    expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(1);

    await act(async () => { resolveRefine(refined); await pressing; });
    expect(hasText(tree, 'Refined suggestion')).toBe(true);
    expect(hasText(tree, 'Dreamer Blanket')).toBe(true);
    expect(input(tree, NAME).props.value).toBe(scraped.name);

    await press(tree, 'Keep Original');
    expect(hasText(tree, 'Refined suggestion')).toBe(false);
    expect(input(tree, NAME).props.value).toBe(scraped.name);
  });

  it('replaces the details once approved, then asks about every time; "no" says where to turn it on', async () => {
    mockRefine.mockResolvedValue(refined);
    const { tree } = await formWithDetails();
    await press(tree, 'Refine');
    await press(tree, 'Use Refined');

    expect(input(tree, NAME).props.value).toBe('Dreamer Blanket');
    expect(input(tree, DESCRIPTION).props.value).toBe('A soft blanket.');
    expect(hasText(tree, 'Refine Every Time?')).toBe(true);

    await press(tree, 'No Thanks');
    expect(mockSaveAutoRefine).toHaveBeenCalledWith('owner-1', false);
    expect(mockUpdateAutoRefineInMemory).toHaveBeenCalledWith(false);
    const howTo = tree.root.findAll(n => typeof n.props.children === 'string' && n.props.children.includes('that list’s settings'));
    expect(howTo.length).toBeGreaterThan(0);
    expect(tree.root.findAll(n => typeof n.props.children === 'string' && n.props.children.includes('Settings › List Preferences')).length).toBeGreaterThan(0);
    await press(tree, 'OK');
    expect(hasText(tree, 'No Problem')).toBe(false);
  });

  it('"yes" turns it on for all lists', async () => {
    mockRefine.mockResolvedValue(refined);
    const { tree } = await formWithDetails();
    await press(tree, 'Refine');
    await press(tree, 'Use Refined');
    await press(tree, 'Yes, Every Time');
    expect(mockSaveAutoRefine).toHaveBeenCalledWith('owner-1', true);
    expect(mockUpdateAutoRefineInMemory).toHaveBeenCalledWith(true);
    expect(hasText(tree, 'No Problem')).toBe(false);
  });

  it('does not ask again once a choice was made, on the account or the list', async () => {
    mockRefine.mockResolvedValue(refined);
    mockAccountAutoRefine = false;
    let { tree } = await formWithDetails();
    await press(tree, 'Refine');
    await press(tree, 'Use Refined');
    expect(hasText(tree, 'Refine Every Time?')).toBe(false);
    act(() => tree.unmount());

    mockAccountAutoRefine = null;
    mockGetList.mockResolvedValue({ id: 'list-1', autoRefineDetails: false });
    ({ tree } = await formWithDetails());
    await press(tree, 'Refine');
    await press(tree, 'Use Refined');
    expect(hasText(tree, 'Refine Every Time?')).toBe(false);
    expect(mockSaveAutoRefine).not.toHaveBeenCalled();
  });

  it('says so when there is nothing to change or the refine fails', async () => {
    const { tree } = await formWithDetails();
    mockRefine.mockResolvedValueOnce(scraped);
    await press(tree, 'Refine');
    expect(Alert.alert).toHaveBeenCalledWith('Already Looks Good', expect.any(String));

    mockRefine.mockRejectedValueOnce(new Error('Refine is not available right now.'));
    await press(tree, 'Refine');
    expect(Alert.alert).toHaveBeenCalledWith('Refine Failed', 'Refine is not available right now.');
    expect(hasText(tree, 'Refined suggestion')).toBe(false);
  });

  it('with every time on, fills in the page text at once, then swaps in the refined text with Undo', async () => {
    mockGetList.mockResolvedValue({ id: 'list-1', autoRefineDetails: true });
    mockFetchMetadata.mockResolvedValue({ title: scraped.name, price: 10, description: scraped.description });
    let resolveRefine!: (value: object) => void;
    mockRefine.mockReturnValue(new Promise(r => { resolveRefine = r; }));
    const { tree } = await renderForm('AddItem', { listId: 'list-1' });
    act(() => input(tree, 'https://...').props.onChangeText('https://comfrt.com/products/b'));
    await press(tree, 'Fill In Details From Link');

    // The page text is in and the button is free again while Refine runs.
    expect(input(tree, NAME).props.value).toBe(scraped.name);
    expect(hasText(tree, 'Fill In Details From Link')).toBe(true);
    expect(mockRefine).toHaveBeenCalledWith(scraped, 'https://comfrt.com/products/b');

    await act(async () => { resolveRefine(refined); });
    expect(input(tree, NAME).props.value).toBe('Dreamer Blanket');
    expect(input(tree, DESCRIPTION).props.value).toBe('A soft blanket.');
    expect(hasText(tree, 'Refined automatically')).toBe(true);
    // Undo takes the Refine link's place: one refine line, never two.
    expect(hasText(tree, 'Refine')).toBe(false);
    expect(hasText(tree, 'Refined suggestion')).toBe(false);
    expect(hasText(tree, 'Refine Every Time?')).toBe(false);

    await press(tree, 'Undo');
    expect(input(tree, NAME).props.value).toBe(scraped.name);
    expect(input(tree, DESCRIPTION).props.value).toBe(scraped.description);
    expect(hasText(tree, 'Undo')).toBe(false);
    expect(hasText(tree, 'Refine')).toBe(true);
  });

  it('never replaces or undoes a field the user changed themselves', async () => {
    mockAccountAutoRefine = true;
    mockFetchMetadata.mockResolvedValue({ title: scraped.name, price: 10, description: scraped.description });
    let resolveRefine!: (value: object) => void;
    mockRefine.mockReturnValue(new Promise(r => { resolveRefine = r; }));
    const { tree } = await renderForm('AddItem', { listId: 'list-1' });
    act(() => input(tree, 'https://...').props.onChangeText('https://comfrt.com/products/b'));
    await press(tree, 'Fill In Details From Link');

    // Typed while Refine was running: kept.
    act(() => input(tree, NAME).props.onChangeText('My own name'));
    await act(async () => { resolveRefine(refined); });
    expect(input(tree, NAME).props.value).toBe('My own name');
    expect(input(tree, DESCRIPTION).props.value).toBe('A soft blanket.');

    // Edited after: Undo leaves the edit alone, and goes once nothing refined is left.
    act(() => input(tree, DESCRIPTION).props.onChangeText('A soft blanket. Lavender please!'));
    expect(hasText(tree, 'Undo')).toBe(false);
  });

  it('offers Undo after using a manual refine too', async () => {
    mockAccountAutoRefine = false;
    mockRefine.mockResolvedValue(refined);
    const { tree } = await formWithDetails();
    await press(tree, 'Refine');
    await press(tree, 'Use Refined');
    expect(input(tree, NAME).props.value).toBe('Dreamer Blanket');
    expect(hasText(tree, 'Refined')).toBe(true);
    expect(hasText(tree, 'Refine')).toBe(false);

    act(() => input(tree, DESCRIPTION).props.onChangeText('Changed by me'));
    await press(tree, 'Undo');
    expect(input(tree, NAME).props.value).toBe(scraped.name);
    expect(input(tree, DESCRIPTION).props.value).toBe('Changed by me');
  });

  it('does not refine automatically when every time is off, when the user typed everything, or say anything if it fails', async () => {
    mockFetchMetadata.mockResolvedValue({ title: scraped.name, price: 10, description: scraped.description });
    let { tree } = await renderForm('AddItem', { listId: 'list-1' });
    act(() => input(tree, 'https://...').props.onChangeText('https://comfrt.com/products/b'));
    await press(tree, 'Fill In Details From Link');
    expect(mockRefine).not.toHaveBeenCalled();
    expect(input(tree, NAME).props.value).toBe(scraped.name);
    act(() => tree.unmount());

    mockAccountAutoRefine = true;
    ({ tree } = await renderForm('AddItem', { listId: 'list-1' }));
    act(() => input(tree, 'https://...').props.onChangeText('https://comfrt.com/products/b'));
    act(() => input(tree, NAME).props.onChangeText('Mine'));
    act(() => input(tree, DESCRIPTION).props.onChangeText('Also mine'));
    await press(tree, 'Fill In Details From Link');
    expect(mockRefine).not.toHaveBeenCalled();
    act(() => tree.unmount());

    mockRefine.mockRejectedValue(new Error('down'));
    ({ tree } = await renderForm('AddItem', { listId: 'list-1' }));
    act(() => input(tree, 'https://...').props.onChangeText('https://comfrt.com/products/b'));
    await press(tree, 'Fill In Details From Link');
    expect(mockRefine).toHaveBeenCalled();
    expect(input(tree, NAME).props.value).toBe(scraped.name);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(hasText(tree, 'Refined automatically')).toBe(false);
  });
});

describe('changedFields', () => {
  it('treats an unchanged price and a saved-again link as unchanged', () => {
    const initial = {
      name: 'Bike', price: '120.00', description: '', url: 'https://shop.example/bike',
      substitutions: false, imageUris: ['a', 'b'], priority: null, tags: [],
    };
    expect(changedFields({
      name: 'Bike', price: 120, description: '', url: 'https://shop.example/bike',
      substitutions: true, imageUris: ['a', 'b'],
    }, initial)).toEqual({ substitutions: true });
  });

  it('counts a new photo order as a change', () => {
    const initial = {
      name: 'Bike', price: '', description: '', url: '', substitutions: false, imageUris: ['a', 'b'],
      priority: null, tags: [],
    };
    expect(changedFields({
      name: 'Bike', price: null, description: '', url: null, substitutions: false, imageUris: ['b', 'a'],
    }, initial)).toEqual({ imageUris: ['b', 'a'] });
  });

  it('counts a priority or tag change, but not the same tags again', () => {
    const initial = {
      name: 'Bike', price: '', description: '', url: '', substitutions: false, imageUris: [],
      priority: 'low' as const, tags: ['Sports'],
    };
    const same = { name: 'Bike', price: null, description: '', url: null, substitutions: false, imageUris: [] };
    expect(changedFields({ ...same, priority: 'low', tags: ['Sports'] }, initial)).toEqual({});
    expect(changedFields({ ...same, priority: null, tags: ['Sports', 'Tech'] }, initial))
      .toEqual({ priority: null, tags: ['Sports', 'Tech'] });
  });
});

describe('item photos', () => {
  const NAME = 'e.g. Lego Star Wars Set';
  const LINK_BUTTON = 'Fill In Details From Link';
  const linkPhotos = ['https://cdn.shop.example/mug-front.jpg', 'https://cdn.shop.example/mug-side.png'];
  /** The photos the carousel shows. */
  const carouselPhotos = (tree: renderer.ReactTestRenderer) =>
    tree.root.find(n => Array.isArray(n.props.uris) && n.props.renderOverlay).props.uris as string[];

  it('fills an empty carousel with the photos from the link, and saves them through moderation', async () => {
    mockFetchMetadata.mockResolvedValueOnce({ title: 'Mug', images: linkPhotos });
    mockUploadFromUrl.mockImplementation(async (url: string) => stored(url.endsWith('.png') ? 'side' : 'front'));
    const { tree } = await renderForm('AddItem', { listId: 'list-1' });
    act(() => input(tree, 'https://...').props.onChangeText('https://shop.example/mug'));
    await press(tree, LINK_BUTTON);
    expect(carouselPhotos(tree)).toEqual(linkPhotos);

    await press(tree, 'Save Item');
    expect(mockUploadFromUrl).toHaveBeenNthCalledWith(1, linkPhotos[0], 'AddItem:link');
    expect(mockUploadFromUrl).toHaveBeenNthCalledWith(2, linkPhotos[1], 'AddItem:link');
    expect(mockAddItem).toHaveBeenCalledWith('list-1', 'owner-1', expect.objectContaining({
      name: 'Mug', imageUris: [stored('front'), stored('side')],
    }));
  });

  it("offers no photos to an under-13 account while their flag is off, and keeps the link's photos out", async () => {
    mockPhotoUploads.itemPhotos = false;
    mockFetchMetadata.mockResolvedValueOnce({ title: 'Mug', images: linkPhotos });
    const { tree } = await renderForm('AddItem', { listId: 'list-1' });
    expect(tree.root.findAll(n => n.props.accessibilityLabel === 'Add photo')).toHaveLength(0);
    act(() => input(tree, 'https://...').props.onChangeText('https://shop.example/mug'));
    await press(tree, LINK_BUTTON);
    expect(tree.root.findAll(n => Array.isArray(n.props.uris) && n.props.renderOverlay)).toHaveLength(0);
    await press(tree, 'Save Item');
    expect(mockUploadFromUrl).not.toHaveBeenCalled();
    expect(mockAddItem).toHaveBeenCalledWith('list-1', 'owner-1', expect.objectContaining({ name: 'Mug' }));
  });

  it("doesn't replace photos the item already has", async () => {
    mockGetItem.mockResolvedValue(existingItem);
    mockFetchMetadata.mockResolvedValueOnce({ title: 'Bike', images: linkPhotos });
    const { tree } = await renderForm('EditItem', { listId: 'list-1', itemId: 'item-1' });
    await press(tree, LINK_BUTTON);
    expect(carouselPhotos(tree)).toEqual(existingItem.imageUris);
  });

  it('adds a picked photo, can make it the cover, and uploads it with the page name', async () => {
    mockGetItem.mockResolvedValue(existingItem);
    mockPicker.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///picked.jpg' }] });
    mockUploadLocal.mockResolvedValueOnce(stored('picked'));
    const { tree } = await renderForm('EditItem', { listId: 'list-1', itemId: 'item-1' });

    await press(tree, 'Add photo');
    expect(carouselPhotos(tree)).toEqual([...existingItem.imageUris, 'file:///picked.jpg']);
    const overlay = tree.root.find(n => Array.isArray(n.props.uris) && n.props.renderOverlay).props.renderOverlay;
    // The overlay for the third photo offers "Make cover".
    const [makeCoverButton] = React.Children.toArray(overlay(2).props.children) as React.ReactElement<any>[];
    expect(makeCoverButton.props.children.props.children).toBe('Make cover');
    await act(async () => { makeCoverButton.props.onPress(); });
    expect(carouselPhotos(tree)[0]).toBe('file:///picked.jpg');

    await press(tree, 'Save Changes');
    expect(mockUploadLocal).toHaveBeenCalledWith('file:///picked.jpg', 'EditItem');
    expect(mockUpdateItem).toHaveBeenCalledWith('item-1', {
      imageUris: [stored('picked'), ...existingItem.imageUris],
    });
  });

  it('takes a flagged photo out and stops the save, keeping the photos already uploaded', async () => {
    const { ImageUploadError } = jest.requireMock('../services/ImageUploadService');
    mockFetchMetadata.mockResolvedValueOnce({ title: 'Mug', images: linkPhotos });
    mockUploadFromUrl
      .mockResolvedValueOnce(stored('front'))
      .mockRejectedValueOnce(new ImageUploadError('This image was flagged.', 'nsfw'));
    const { tree } = await renderForm('AddItem', { listId: 'list-1' });
    act(() => input(tree, NAME).props.onChangeText('Mug'));
    act(() => input(tree, 'https://...').props.onChangeText('https://shop.example/mug'));
    await press(tree, LINK_BUTTON);
    await press(tree, 'Save Item');

    expect(Alert.alert).toHaveBeenCalledWith('Photo Not Allowed', expect.stringContaining('removed'));
    expect(mockAddItem).not.toHaveBeenCalled();
    expect(carouselPhotos(tree)).toEqual([stored('front')]);

    // Saving again doesn't upload the first photo twice.
    mockUploadFromUrl.mockClear();
    await press(tree, 'Save Item');
    expect(mockUploadFromUrl).not.toHaveBeenCalled();
    expect(mockAddItem).toHaveBeenCalledWith('list-1', 'owner-1', expect.objectContaining({
      imageUris: [stored('front')],
    }));
  });
});

describe('shared from another app', () => {
  const NAME = 'e.g. Lego Star Wars Set';
  const carouselPhotos = (tree: renderer.ReactTestRenderer) =>
    tree.root.find(n => Array.isArray(n.props.uris) && n.props.renderOverlay).props.uris as string[];
  const pagePhotos = ['https://cdn.shop.example/mug-front.jpg', 'https://cdn.shop.example/mug-side.png'];

  it('reads the shared link at once, bringing in its name, price and photos', async () => {
    mockFetchMetadata.mockResolvedValueOnce({ title: 'Mug', price: 12, images: pagePhotos });
    const { tree } = await renderForm('AddItem', {
      listId: 'list-1',
      shared: { url: 'https://shop.example/mug', title: 'Mug | Shop', imageUris: [] },
    });
    expect(mockFetchMetadata).toHaveBeenCalledWith('https://shop.example/mug');
    expect(input(tree, 'https://...').props.value).toBe('https://shop.example/mug');
    expect(input(tree, NAME).props.value).toBe('Mug');
    expect(input(tree, '0.00').props.value).toBe('12.00');
    expect(carouselPhotos(tree)).toEqual(pagePhotos);
  });

  it('puts shared photos first and adds the page’s after them, then saves them all', async () => {
    mockFetchMetadata.mockResolvedValueOnce({ title: 'Mug', images: pagePhotos });
    mockUploadLocal.mockResolvedValue(stored('shared'));
    mockUploadFromUrl.mockImplementation(async (url: string) => stored(url.endsWith('.png') ? 'side' : 'front'));
    const { tree } = await renderForm('AddItem', {
      listId: 'list-1',
      shared: { url: 'https://shop.example/mug', title: null, imageUris: ['file:///cache/shared.jpg'] },
    });
    expect(carouselPhotos(tree)).toEqual(['file:///cache/shared.jpg', ...pagePhotos]);

    await press(tree, 'Save Item');
    expect(mockUploadLocal).toHaveBeenCalledWith('file:///cache/shared.jpg', 'AddItem');
    expect(mockAddItem).toHaveBeenCalledWith('list-1', 'owner-1', expect.objectContaining({
      name: 'Mug', imageUris: [stored('shared'), stored('front'), stored('side')],
    }));
  });

  it('uses the shared text as the name when the page gives none', async () => {
    mockFetchMetadata.mockResolvedValueOnce({});
    const { tree } = await renderForm('AddItem', {
      listId: 'list-1',
      shared: { url: 'https://shop.example/mug', title: 'Blue mug', imageUris: [] },
    });
    expect(input(tree, NAME).props.value).toBe('Blue mug');
  });

  it('takes just photos and a name when nothing links', async () => {
    const { tree } = await renderForm('AddItem', {
      listId: 'list-1',
      shared: { url: null, title: 'Slippers', imageUris: ['file:///cache/a.jpg'] },
    });
    expect(mockFetchMetadata).not.toHaveBeenCalled();
    expect(input(tree, NAME).props.value).toBe('Slippers');
    expect(carouselPhotos(tree)).toEqual(['file:///cache/a.jpg']);
  });

  it('leaves shared photos out for an under-13 account without photo uploads', async () => {
    mockPhotoUploads.itemPhotos = false;
    const { tree } = await renderForm('AddItem', {
      listId: 'list-1',
      shared: { url: null, title: 'Slippers', imageUris: ['file:///cache/a.jpg'] },
    });
    expect(tree.root.findAll(n => Array.isArray(n.props.uris) && n.props.renderOverlay)).toHaveLength(0);
  });
});
