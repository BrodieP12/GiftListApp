import React from 'react';
import { Alert } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { useShareIntentContext } from 'expo-share-intent';
import { ShareIntentHandler, openSharedDraft } from './ShareIntentHandler';
import { describeDraft } from '../modals/SharedItemSheet';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('expo-share-intent', () => ({ useShareIntentContext: jest.fn() }));
jest.mock('../../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
jest.mock('../../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../../theme/ThemeContext', () => ({
  useAppTheme: () => ({ colors: { card: '#fff', text: '#000', textDim: '#888', border: '#ddd', primary: '#f00' } }),
}));
let mockUser: { uid: string } | null = { uid: 'me' };
jest.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: mockUser }) }));
const mockCreateList = jest.fn();
jest.mock('../../hooks/useLists', () => ({
  useLists: () => ({
    ownedLists: [
      { id: 'l1', ownerId: 'me', title: 'Birthday', isPrivate: false },
      { id: 'l2', ownerId: 'me', title: 'Secret', isPrivate: true },
    ],
    loading: false,
    createList: mockCreateList,
  }),
}));
jest.mock('../modals/CreateList', () => ({ CreateListModal: () => null }));

const mockContext = useShareIntentContext as jest.Mock;
const reset = jest.fn();

const linkShare = {
  hasShareIntent: true,
  resetShareIntent: reset,
  shareIntent: { type: 'text', text: 'https://shop.example/mug', webUrl: 'https://shop.example/mug', files: null, meta: { title: 'Mug' } },
};

const render = () => {
  const nav = { navigate: jest.fn() };
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<ShareIntentHandler navigationRef={{ current: nav }} />);
  });
  return { tree, nav };
};

beforeEach(() => {
  jest.clearAllMocks();
  mockUser = { uid: 'me' };
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

describe('ShareIntentHandler', () => {
  it('shows nothing when nothing was shared', () => {
    mockContext.mockReturnValue({ hasShareIntent: false, resetShareIntent: reset, shareIntent: {} });
    expect(render().tree.toJSON()).toBeNull();
  });

  it('waits for sign-in before offering the lists', () => {
    mockUser = null;
    mockContext.mockReturnValue(linkShare);
    expect(render().tree.toJSON()).toBeNull();
    expect(reset).not.toHaveBeenCalled();
  });

  it('opens Add Item over the chosen list with the shared link', () => {
    mockContext.mockReturnValue(linkShare);
    const { tree, nav } = render();
    act(() => tree.root.findByProps({ testID: 'shared-pick-l1' }).props.onPress());

    expect(reset).toHaveBeenCalled();
    expect(nav.navigate).toHaveBeenNthCalledWith(1, 'ListsTab', {
      screen: 'ListDetail', params: { listId: 'l1', ownerId: 'me' }, initial: false,
    });
    expect(nav.navigate).toHaveBeenNthCalledWith(2, 'ListsTab', {
      screen: 'AddItem',
      params: { listId: 'l1', shared: { url: 'https://shop.example/mug', title: 'Mug', imageUris: [] } },
    });
  });

  it('lets it go, with a message, when the share has nothing usable', () => {
    mockContext.mockReturnValue({
      hasShareIntent: true,
      resetShareIntent: reset,
      shareIntent: { type: 'file', files: [{ path: 'file:///a.mp4', mimeType: 'video/mp4' }], webUrl: null, text: null },
    });
    render();
    expect(reset).toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith('Can’t Add That', expect.any(String));
  });

  it('clears the share on Cancel', () => {
    mockContext.mockReturnValue(linkShare);
    const { tree, nav } = render();
    act(() => tree.root.findByProps({ accessibilityLabel: 'Cancel' }).props.onPress());
    expect(reset).toHaveBeenCalled();
    expect(nav.navigate).not.toHaveBeenCalled();
  });
});

describe('describeDraft', () => {
  it('names the site and counts the photos', () => {
    expect(describeDraft({ url: 'https://www.amazon.com/dp/1', title: null, imageUris: ['a', 'b'] }))
      .toBe('amazon.com · 2 photos');
    expect(describeDraft({ url: null, title: 'x', imageUris: ['a'] })).toBe('1 photo');
  });
});

describe('openSharedDraft', () => {
  it('does nothing before navigation is ready', () => {
    expect(() => openSharedDraft(null, { id: 'l1', ownerId: 'me' }, { url: null, title: 'x', imageUris: [] })).not.toThrow();
  });
});
