import React from 'react';
import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { FeatureFlags, useFlag } from '../useFlag';
import { FeaturePackService } from '../../services/FeaturePacks';

let mockRemoteOn = new Set<string>();
jest.mock('posthog-react-native', () => ({
  useFeatureFlag: (flag: string) => mockRemoteOn.has(flag),
}));

const Probe = ({ flag }: { flag: any }) => <Text>{String(useFlag(flag))}</Text>;
const read = (tree: renderer.ReactTestRenderer) => tree.root.findByType(Text).props.children;

beforeEach(() => FeaturePackService._reset());

it('is off while PostHog has the flag off, whatever the user chose', async () => {
  mockRemoteOn = new Set();
  let tree!: renderer.ReactTestRenderer;
  act(() => { tree = renderer.create(<Probe flag={FeatureFlags.claimStages} />); });
  await act(async () => { await FeaturePackService.load(); });
  expect(read(tree)).toBe('false');
});

it('follows the user turning its feature pack off and on', async () => {
  mockRemoteOn = new Set([FeatureFlags.claimStages]);
  let tree!: renderer.ReactTestRenderer;
  act(() => { tree = renderer.create(<Probe flag={FeatureFlags.claimStages} />); });
  await act(async () => { await FeaturePackService.load(); });
  expect(read(tree)).toBe('true');

  await act(async () => { await FeaturePackService.setPackOn('gift-progress', false); });
  expect(read(tree)).toBe('false');

  await act(async () => { await FeaturePackService.setPackOn('gift-progress', true); });
  expect(read(tree)).toBe('true');
});
