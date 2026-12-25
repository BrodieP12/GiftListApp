import React from 'react';
import { Alert, Switch } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { ListEditScreen } from './ListEditScreen';
import { ListService } from '../services/ListService';
import { UserService } from '../services/UserService';
import DatePicker from '../components/common/DatePicker';
import { ImageUploadService } from '../services/ImageUploadService';
import * as ImagePicker from 'expo-image-picker';

// Stable objects, as React Navigation gives: the screen's loader depends on them.
const mockNavigation = { goBack: jest.fn() };
const mockRoute = { params: { listId: 'list-1' } };
jest.mock('@react-navigation/native', () => ({
  useRoute: () => mockRoute,
  useNavigation: () => mockNavigation,
}));
jest.mock('react-native-gesture-handler', () => {
  const { ScrollView } = jest.requireActual('react-native');
  return { ScrollView };
});
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
// One stable user object, as the real auth context gives.
const mockAuth = { user: { uid: 'owner-1', autoRefineDetails: true as boolean | null } };
jest.mock('../hooks/useAuth', () => ({ useAuth: () => mockAuth }));
jest.mock('../services/ListService', () => ({
  ListService: {
    getList: jest.fn(),
    getMembers: jest.fn().mockResolvedValue([]),
    setMemberDate: jest.fn().mockResolvedValue(undefined),
    updateList: jest.fn().mockResolvedValue(undefined),
  },
}));
jest.mock('../services/UserService', () => ({ UserService: { getUserProfiles: jest.fn() } }));
jest.mock('../services/ShareService', () => ({ ShareService: {}, sharerNameFor: jest.fn() }));
jest.mock('../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
let mockOccasions = false;
jest.mock('../hooks/useFlag', () => ({
  FeatureFlags: { occasions: 'occasions' },
  useFlag: (flag: string) => flag === 'occasions' && mockOccasions,
}));
jest.mock('../components/common/DatePicker', () => ({ __esModule: true, default: () => null }));
const mockPhotoUploads = { profilePhoto: true, itemPhotos: true, listCovers: true };
jest.mock('../hooks/usePhotoUploads', () => ({ usePhotoUploads: () => mockPhotoUploads }));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock('../services/ImageUploadService', () => {
  class MockImageUploadError extends Error {
    reason: string;
    constructor(message: string, reason: string) { super(message); this.reason = reason; }
  }
  return {
    ImageUploadError: MockImageUploadError,
    ImageUploadService: { uploadItemImage: jest.fn() },
    isStoredItemImage: (uri: string) => uri.includes('/storage/v1/object/public/item-images/'),
  };
});

const mockGetList = ListService.getList as jest.Mock;
const mockUpdateList = ListService.updateList as jest.Mock;
const baseList = {
  id: 'list-1', ownerId: 'owner-1', title: 'Birthday', isPrivate: true, isArchived: false,
  inheritStorePreferences: true, preferredRetailers: null, createdAt: null,
};

async function render(autoRefineDetails: boolean | null, extra: Record<string, unknown> = {}) {
  mockGetList.mockResolvedValue({ ...baseList, autoRefineDetails, ...extra });
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<ListEditScreen />); });
  return tree;
}

const refineSwitch = (tree: renderer.ReactTestRenderer, label: string) =>
  tree.root.findAllByType(Switch).find(s => s.props.accessibilityLabel === label)!;
const text = (tree: renderer.ReactTestRenderer, t: string) =>
  tree.root.findAll(n => n.props.children === t).length > 0;

async function save(tree: renderer.ReactTestRenderer) {
  const node = tree.root.find(n => n.props.title === 'Save Changes');
  await act(async () => { await node.props.onPress(); });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth.user.autoRefineDetails = true;
  mockPhotoUploads.listCovers = true;
  mockOccasions = false;
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

describe('Refine Link Details', () => {
  it('follows the account setting by default and saves that as null', async () => {
    const tree = await render(null);
    expect(text(tree, 'Using your account setting (on)')).toBe(true);
    expect(refineSwitch(tree, 'Refine every time on this list')).toBeUndefined();
    await save(tree);
    expect(mockUpdateList).toHaveBeenCalledWith('list-1', expect.objectContaining({ autoRefineDetails: null }));
  });

  it("saves the list's own choice", async () => {
    const tree = await render(null);
    act(() => refineSwitch(tree, 'Use account setting for Refine').props.onValueChange(false));
    expect(refineSwitch(tree, 'Refine every time on this list').props.value).toBe(true);
    act(() => refineSwitch(tree, 'Refine every time on this list').props.onValueChange(false));
    await save(tree);
    expect(mockUpdateList).toHaveBeenCalledWith('list-1', expect.objectContaining({ autoRefineDetails: false }));
  });

  it("shows a list's saved choice", async () => {
    mockAuth.user.autoRefineDetails = false;
    const tree = await render(true);
    expect(text(tree, 'Custom setting for this list')).toBe(true);
    expect(refineSwitch(tree, 'Refine every time on this list').props.value).toBe(true);
  });
});

describe('Cover Photo', () => {
  const STORED = 'https://abc.supabase.co/storage/v1/object/public/item-images/owner-1/a.jpg';
  const UPLOADED = 'https://abc.supabase.co/storage/v1/object/public/item-images/owner-1/b.jpg';
  const mockUpload = ImageUploadService.uploadItemImage as jest.Mock;
  const mockPicker = ImagePicker.launchImageLibraryAsync as jest.Mock;
  const press = async (tree: renderer.ReactTestRenderer, label: string) => {
    const node = tree.root.findAll(n => n.props.accessibilityRole === 'button'
      && n.findAll(c => c.props.children === label).length > 0)[0];
    await act(async () => { await node.props.onPress(); });
  };
  const coverShown = (tree: renderer.ReactTestRenderer) =>
    tree.root.findAll(n => n.props.accessibilityLabel === 'List cover photo' && n.props.source)
      .map(n => n.props.source.uri)[0];

  it('leaves an unchanged cover out of the save', async () => {
    const tree = await render(null, { coverPhotoUrl: STORED });
    expect(coverShown(tree)).toBe(STORED);
    await save(tree);
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockUpdateList.mock.calls[0][1]).not.toHaveProperty('coverPhotoUrl');
  });

  it('uploads a newly picked photo through moderation on save', async () => {
    mockPicker.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///cover.jpg' }] });
    mockUpload.mockResolvedValue(UPLOADED);
    const tree = await render(null);
    await press(tree, 'Add Cover Photo');
    expect(coverShown(tree)).toBe('file:///cover.jpg');
    await save(tree);
    expect(mockUpload).toHaveBeenCalledWith('file:///cover.jpg', 'ListEdit', 'list_cover');
    expect(mockUpdateList).toHaveBeenCalledWith('list-1', expect.objectContaining({ coverPhotoUrl: UPLOADED }));
  });

  it("hides covers from an under-13 account while their flag is off, but lets them remove one", async () => {
    mockPhotoUploads.listCovers = false;
    let tree = await render(null);
    expect(text(tree, 'Cover Photo')).toBe(false);
    tree = await render(null, { coverPhotoUrl: STORED });
    expect(text(tree, 'Change Photo')).toBe(false);
    await press(tree, 'Remove Photo');
    await save(tree);
    expect(mockUpdateList).toHaveBeenCalledWith('list-1', expect.objectContaining({ coverPhotoUrl: null }));
  });

  it('saves a removed cover as null', async () => {
    const tree = await render(null, { coverPhotoUrl: STORED });
    await press(tree, 'Remove Photo');
    expect(coverShown(tree)).toBeUndefined();
    await save(tree);
    expect(mockUpdateList).toHaveBeenCalledWith('list-1', expect.objectContaining({ coverPhotoUrl: null }));
  });

  it('stops the save and restores the old cover when the photo is flagged', async () => {
    const { ImageUploadError } = jest.requireMock('../services/ImageUploadService');
    mockPicker.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///bad.jpg' }] });
    mockUpload.mockRejectedValue(new ImageUploadError('This image was flagged.', 'nsfw'));
    const tree = await render(null, { coverPhotoUrl: STORED });
    await press(tree, 'Change Photo');
    await save(tree);
    expect(mockUpdateList).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith('Photo Not Allowed', 'This image was flagged.');
    expect(coverShown(tree)).toBe(STORED);
  });
});

describe('A different day with someone', () => {
  const mockSetDate = ListService.setMemberDate as jest.Mock;
  const occasion = { occasionKind: 'christmas', occasionDate: '2026-12-25', occasionRepeats: false };
  const pressable = (tree: renderer.ReactTestRenderer, testID: string) =>
    tree.root.findAll(n => n.props.testID === testID && n.props.onPress);

  beforeEach(() => {
    mockOccasions = true;
    (ListService.getMembers as jest.Mock).mockResolvedValueOnce([
      { userId: 'jo', celebrateOn: null }, { userId: 'kim', celebrateOn: '2027-01-10' },
    ]);
    (UserService.getUserProfiles as jest.Mock).mockResolvedValueOnce([
      { id: 'jo', displayName: 'jo' }, { id: 'kim', displayName: 'kim' },
    ]);
  });

  it('saves only the days that changed', async () => {
    const tree = await render(null, occasion);
    await act(async () => { pressable(tree, 'member-date')[0].props.onPress(); });
    const picker = tree.root.findByType(DatePicker as any);
    await act(async () => { picker.props.onChange({ type: 'set' }, new Date(2027, 0, 3)); });
    expect(mockSetDate).not.toHaveBeenCalled();
    await save(tree);
    expect(mockSetDate.mock.calls).toEqual([['list-1', 'jo', '2027-01-03']]);
  });

  it('goes back to the list’s day', async () => {
    const tree = await render(null, occasion);
    await act(async () => { pressable(tree, 'member-date-clear')[0].props.onPress(); });
    await save(tree);
    expect(mockSetDate.mock.calls).toEqual([['list-1', 'kim', null]]);
  });

  it('isn’t offered on a list with no date', async () => {
    const tree = await render(null);
    expect(pressable(tree, 'member-date')).toHaveLength(0);
    await save(tree);
    expect(mockSetDate).not.toHaveBeenCalled();
  });
});
