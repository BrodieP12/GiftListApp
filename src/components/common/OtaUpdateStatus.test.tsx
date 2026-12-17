import React from 'react';
import { Text } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { useUpdates } from 'expo-updates';
import { OtaUpdateStatus } from './OtaUpdateStatus';
import { ProgressRing, normalizeProgress } from './ProgressRing';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('expo-updates', () => ({ useUpdates: jest.fn() }));
jest.mock('../../theme/ThemeContext', () => ({
  useAppTheme: () => ({ colors: { textDim: '#888', border: '#ddd' } }),
}));

const mockedUseUpdates = useUpdates as jest.Mock;

// The ring animates; fake timers plus unmounting keep that inside each test.
let mounted: ReactTestRenderer[] = [];
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  act(() => mounted.forEach((tree) => tree.unmount()));
  mounted = [];
  jest.useRealTimers();
});

const render = (state: { isDownloading?: boolean; downloadProgress?: number; isUpdatePending?: boolean }) => {
  mockedUseUpdates.mockReturnValue({ isDownloading: false, isUpdatePending: false, ...state });
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<OtaUpdateStatus />);
  });
  mounted.push(tree);
  return tree;
};

const allText = (tree: ReactTestRenderer) =>
  tree.root.findAllByType(Text).map((node) => [node.props.children].flat().join(''));

describe('OtaUpdateStatus', () => {
  it('renders nothing when no update is downloading or waiting', () => {
    expect(render({}).toJSON()).toBeNull();
  });

  it('shows a filling ring with the reported progress while downloading', () => {
    const tree = render({ isDownloading: true, downloadProgress: 0.4 });
    expect(allText(tree)).toContain('Downloading update');
    expect(tree.root.findByType(ProgressRing).props.progress).toBe(0.4);
  });

  it('spins (no progress) while nothing has been reported, as at launch', () => {
    const tree = render({ isDownloading: true, downloadProgress: 0 });
    expect(tree.root.findByType(ProgressRing).props.progress).toBeUndefined();
  });

  it('says the update applies next launch once downloaded', () => {
    const tree = render({ isUpdatePending: true });
    expect(allText(tree)).toContain('Update ready • Applies next time you open GiftList');
    expect(tree.root.findAllByType(ProgressRing)).toHaveLength(0);
  });
});

describe('normalizeProgress', () => {
  it('clamps to 0..1 and treats non-numbers as unknown', () => {
    expect(normalizeProgress(0.5)).toBe(0.5);
    expect(normalizeProgress(1.7)).toBe(1);
    expect(normalizeProgress(-1)).toBe(0);
    expect(normalizeProgress(undefined)).toBeUndefined();
    expect(normalizeProgress(NaN)).toBeUndefined();
  });
});
