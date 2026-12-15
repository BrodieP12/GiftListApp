import React from 'react';
import { Alert, Switch, Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { PrivacySettingsScreen } from './PrivacySettingsScreen';
import { UserService } from '../services/UserService';

jest.mock('react-native-gesture-handler', () => {
  const { ScrollView } = jest.requireActual('react-native');
  return { ScrollView };
});
jest.mock('../services/UserService', () => ({
  UserService: { updateAnalyticsOptOut: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../config/posthog', () => ({ posthog: undefined }));

const mockAuth: { user: any; updateAnalyticsOptOut: jest.Mock } = {
  user: null,
  updateAnalyticsOptOut: jest.fn(),
};
jest.mock('../hooks/useAuth', () => ({ useAuth: () => mockAuth }));

const render = () => {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<PrivacySettingsScreen />);
  });
  return tree;
};
const allText = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAllByType(Text).map((n) => [n.props.children].flat().join(''));

beforeEach(() => jest.clearAllMocks());

it('lets an adult turn sharing off, saving it to the account', async () => {
  mockAuth.user = { uid: 'u1', minorProtection: { isMinor: false }, analyticsOptOut: false };
  const tree = render();
  const toggle = tree.root.findByType(Switch);
  expect(toggle.props.value).toBe(true);
  expect(toggle.props.disabled).toBe(false);

  await act(async () => {
    await toggle.props.onValueChange(false);
  });
  expect(UserService.updateAnalyticsOptOut).toHaveBeenCalledWith('u1', true);
  expect(mockAuth.updateAnalyticsOptOut).toHaveBeenCalledWith(true);
  act(() => tree.unmount());
});

it('keeps the setting unchanged and says so when saving fails', async () => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  (UserService.updateAnalyticsOptOut as jest.Mock).mockRejectedValueOnce(new Error('offline'));
  mockAuth.user = { uid: 'u1', minorProtection: { isMinor: false }, analyticsOptOut: true };
  const tree = render();
  await act(async () => {
    await tree.root.findByType(Switch).props.onValueChange(true);
  });
  expect(mockAuth.updateAnalyticsOptOut).not.toHaveBeenCalled();
  expect(Alert.alert).toHaveBeenCalledWith('Save Issue', expect.any(String));
  act(() => tree.unmount());
});

it("shows sharing off and locked for a child's account", () => {
  mockAuth.user = { uid: 'k1', minorProtection: { isMinor: true }, analyticsOptOut: false };
  const tree = render();
  const toggle = tree.root.findByType(Switch);
  expect(toggle.props.value).toBe(false);
  expect(toggle.props.disabled).toBe(true);
  expect(allText(tree).join(' ')).toContain('never collected for accounts of children under 13');
  act(() => tree.unmount());
});
