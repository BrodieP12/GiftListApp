import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { SettingsScreen } from './SettingsScreen';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

let mockNotificationsFlag = false;
let mockEmailTrackingFlag = false;
jest.mock('../hooks/useFlag', () => ({
  FeatureFlags: { notifications: 'notifications', emailTracking: 'email-tracking' },
  useFlag: (flag: string) => (flag === 'email-tracking' ? mockEmailTrackingFlag : mockNotificationsFlag),
}));

// TouchableOpacity shows up as more than one node carrying the testID, so dedupe.
const tileRoutes = (tree: renderer.ReactTestRenderer) => [
  ...new Set(
    tree.root
      .findAll(n => typeof n.props.testID === 'string' && n.props.testID.startsWith('settings-tile-') && n.props.onPress)
      .map(n => n.props.testID.replace('settings-tile-', '')),
  ),
];

const render = () => {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<SettingsScreen />);
  });
  return tree;
};

beforeEach(() => mockNavigate.mockClear());

it('shows a tile for each settings page, hiding notifications behind its flag', () => {
  mockNotificationsFlag = false;
  let tree = render();
  expect(tileRoutes(tree)).toEqual(['AccountSettings', 'AppearanceSettings', 'FeaturesSettings', 'PrivacySettings', 'ArchivedLists', 'Account']);
  act(() => tree.unmount());

  mockNotificationsFlag = true;
  tree = render();
  expect(tileRoutes(tree)).toEqual([
    'AccountSettings', 'AppearanceSettings', 'FeaturesSettings', 'NotificationSettings', 'PrivacySettings', 'ArchivedLists', 'Account',
  ]);
  act(() => tree.unmount());
});

it('shows Deliveries only with order tracking on', () => {
  mockNotificationsFlag = false;
  mockEmailTrackingFlag = true;
  const tree = render();
  expect(tileRoutes(tree)).toEqual(['AccountSettings', 'AppearanceSettings', 'FeaturesSettings', 'Deliveries', 'PrivacySettings', 'ArchivedLists', 'Account']);
  act(() => tree.unmount());
  mockEmailTrackingFlag = false;
});

it('opens the page for the tapped tile', () => {
  mockNotificationsFlag = true;
  const tree = render();
  const tile = tree.root.findAll(n => n.props.testID === 'settings-tile-AppearanceSettings' && n.props.onPress)[0];
  act(() => tile.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('AppearanceSettings');
  act(() => tree.unmount());
});
