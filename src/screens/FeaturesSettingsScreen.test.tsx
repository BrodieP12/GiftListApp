import React from 'react';
import { Switch } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { FeaturesSettingsScreen } from './FeaturesSettingsScreen';
import { FeaturePackService } from '../services/FeaturePacks';

jest.mock('react-native-gesture-handler', () => {
  const { ScrollView } = jest.requireActual('react-native');
  return { ScrollView };
});
jest.mock('../config/posthog', () => ({ posthog: undefined }));

let mockRemoteOn = new Set<string>();
jest.mock('posthog-react-native', () => ({
  useFeatureFlag: (flag: string) => mockRemoteOn.has(flag),
}));

const render = () => {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<FeaturesSettingsScreen />);
  });
  return tree;
};
const packIds = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAllByType(Switch).map(s => String(s.props.testID).replace('feature-pack-switch-', ''));

beforeEach(() => {
  FeaturePackService._reset();
});

it('lists only the packs PostHog has rolled out to this user', async () => {
  mockRemoteOn = new Set(['claim-stages', 'thank-yous']);
  const tree = render();
  await act(async () => { await FeaturePackService.load(); });
  expect(packIds(tree)).toEqual(['gift-progress', 'occasions']);
  act(() => tree.unmount());
});

it('says so when nothing is optional yet', async () => {
  mockRemoteOn = new Set();
  const tree = render();
  await act(async () => { await FeaturePackService.load(); });
  expect(tree.root.findAll(n => n.props.testID === 'features-empty').length).toBeGreaterThan(0);
  act(() => tree.unmount());
});

it('turns a pack off with its switch', async () => {
  mockRemoteOn = new Set(['claim-stages']);
  const tree = render();
  await act(async () => { await FeaturePackService.load(); });
  const toggle = tree.root.findByType(Switch);
  expect(toggle.props.value).toBe(true);
  await act(async () => { toggle.props.onValueChange(false); });
  expect(FeaturePackService.isPackOn('gift-progress')).toBe(false);
  expect(tree.root.findByType(Switch).props.value).toBe(false);
  act(() => tree.unmount());
});
