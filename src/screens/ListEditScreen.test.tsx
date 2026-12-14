import React from 'react';
import { Alert, Switch } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { ListEditScreen } from './ListEditScreen';
import { ListService } from '../services/ListService';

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
    getMemberIds: jest.fn().mockResolvedValue([]),
    updateList: jest.fn().mockResolvedValue(undefined),
  },
}));
jest.mock('../services/UserService', () => ({ UserService: { getUserProfiles: jest.fn() } }));
jest.mock('../services/ShareService', () => ({ ShareService: {}, sharerNameFor: jest.fn() }));
jest.mock('../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../config/posthog', () => ({ posthog: { capture: jest.fn() } }));

const mockGetList = ListService.getList as jest.Mock;
const mockUpdateList = ListService.updateList as jest.Mock;
const baseList = {
  id: 'list-1', ownerId: 'owner-1', title: 'Birthday', isPrivate: true, isArchived: false,
  inheritStorePreferences: true, preferredRetailers: null, createdAt: null,
};

async function render(autoRefineDetails: boolean | null) {
  mockGetList.mockResolvedValue({ ...baseList, autoRefineDetails });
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
