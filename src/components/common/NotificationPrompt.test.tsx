import React from 'react';
import { Text, TouchableOpacity } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { NotificationPrompt } from './NotificationPrompt';
import { NotificationService } from '../../services/NotificationService';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({ user: { uid: 'u1', createdAt: new Date(), notificationPreferences: null } }),
}));
jest.mock('../../hooks/useAppUpdate', () => ({ useAppUpdate: () => ({ updateInfo: null }) }));
let mockFlag = true;
jest.mock('../../hooks/useFlag', () => ({
  FeatureFlags: { notifications: 'notifications' },
  useFlag: () => mockFlag,
}));

const flush = () => act(async () => {});
const texts = (tree: ReactTestRenderer) =>
  tree.root.findAllByType(Text).map((node) => [node.props.children].flat().join(''));
const button = (tree: ReactTestRenderer, label: string) =>
  tree.root
    .findAllByType(TouchableOpacity)
    .find((node) => node.findAllByType(Text).some((t) => t.props.children === label))!;

const render = async (ready: boolean) => {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(<NotificationPrompt ready={ready} />);
  });
  await flush();
  return tree;
};

describe('NotificationPrompt', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    mockFlag = true;
    jest.spyOn(NotificationService, 'markOffered').mockResolvedValue();
  });

  it('waits for What\'s New before asking', async () => {
    const shouldOffer = jest.spyOn(NotificationService, 'shouldOfferOnLaunch').mockResolvedValue(true);
    const tree = await render(false);
    expect(shouldOffer).not.toHaveBeenCalled();
    expect(texts(tree)).not.toContain('Turn on notifications?');
  });

  it('stays hidden while the notifications flag is off', async () => {
    mockFlag = false;
    const shouldOffer = jest.spyOn(NotificationService, 'shouldOfferOnLaunch').mockResolvedValue(true);
    await render(true);
    expect(shouldOffer).not.toHaveBeenCalled();
  });

  it('asks once and turns notifications on from Turn on', async () => {
    jest.spyOn(NotificationService, 'shouldOfferOnLaunch').mockResolvedValue(true);
    const enable = jest.spyOn(NotificationService, 'enableFromOffer').mockResolvedValue();
    const tree = await render(true);

    expect(texts(tree)).toContain('Turn on notifications?');
    expect(NotificationService.markOffered).toHaveBeenCalledTimes(1);

    await act(async () => button(tree, 'Turn on').props.onPress());
    expect(enable).toHaveBeenCalledTimes(1);
  });

  it('Not now closes without asking Android', async () => {
    jest.spyOn(NotificationService, 'shouldOfferOnLaunch').mockResolvedValue(true);
    const enable = jest.spyOn(NotificationService, 'enableFromOffer').mockResolvedValue();
    const tree = await render(true);

    await act(async () => button(tree, 'Not now').props.onPress());
    expect(enable).not.toHaveBeenCalled();
  });
});
