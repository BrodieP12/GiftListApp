import React from 'react';
import { AccessibilityInfo, Text, View } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { FadeIn, Reveal, RotatingChevron } from './Motion';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));

let reduceMotion = false;
let mounted: ReactTestRenderer[] = [];

beforeEach(() => {
  jest.useFakeTimers();
  reduceMotion = false;
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(() => Promise.resolve(reduceMotion));
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockReturnValue({ remove: jest.fn() } as any);
});
afterEach(() => {
  act(() => mounted.forEach((tree) => tree.unmount()));
  mounted = [];
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const render = async (node: React.ReactElement) => {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(node);
  });
  mounted.push(tree);
  return tree;
};

const panel = (visible: boolean) => (
  <Reveal visible={visible} testID="reveal">
    <Text testID="content">Sort by</Text>
  </Reveal>
);

/** Fires the measuring view's onLayout, as the phone would. */
const layOut = (tree: ReactTestRenderer, height: number) => {
  const measurer = tree.root.findAll((n) => n.type === View && typeof n.props.onLayout === 'function')[0];
  act(() => measurer.props.onLayout({ nativeEvent: { layout: { height, width: 300, x: 0, y: 0 } } }));
};

const flatStyle = (tree: ReactTestRenderer) => {
  const outer = tree.root.findAll((n) => n.props.testID === 'reveal' && n.props.style !== undefined)[0];
  return Object.assign({}, ...[outer.props.style].flat(Infinity).filter(Boolean));
};

describe('Reveal', () => {
  it('shows content that is visible from the start without animating', async () => {
    const tree = await render(panel(true));
    expect(tree.root.findAll((n) => n.props.testID === 'content').length).toBeGreaterThan(0);
    expect(flatStyle(tree).height).toBeUndefined();
  });

  it('still opens fully if its content never reports a size', async () => {
    // Seen on Android: the list's Filter panel turned "open" but stayed at
    // zero height because the slide never started.
    const tree = await render(panel(false));
    await act(async () => tree.update(panel(true)));
    // No layOut(): the block is stuck at its starting (zero) height...
    expect(flatStyle(tree).height).toBeDefined();
    act(() => jest.advanceTimersByTime(1000));
    // ...until the safety timer snaps it open.
    expect(flatStyle(tree).height).toBeUndefined();
    expect(flatStyle(tree).opacity).toBe(1);
  });

  it('renders nothing while hidden', async () => {
    const tree = await render(panel(false));
    expect(tree.root.findAll((n) => n.props.testID === 'content')).toHaveLength(0);
  });

  it('slides open once measured, then takes its natural height', async () => {
    const tree = await render(panel(false));
    await act(async () => tree.update(panel(true)));
    expect(tree.root.findAll((n) => n.props.testID === 'content').length).toBeGreaterThan(0);
    // Mid-animation the block has a fixed, animated height.
    layOut(tree, 120);
    expect(flatStyle(tree).height).toBeDefined();
    act(() => jest.advanceTimersByTime(1000));
    expect(flatStyle(tree).height).toBeUndefined();
  });

  it('keeps content until it has slid shut', async () => {
    const tree = await render(panel(true));
    layOut(tree, 120);
    await act(async () => tree.update(panel(false)));
    expect(tree.root.findAll((n) => n.props.testID === 'content').length).toBeGreaterThan(0);
    act(() => jest.advanceTimersByTime(1000));
    expect(tree.root.findAll((n) => n.props.testID === 'content')).toHaveLength(0);
  });

  it('hides straight away with Reduce Motion on', async () => {
    reduceMotion = true;
    const tree = await render(panel(true));
    layOut(tree, 120);
    await act(async () => tree.update(panel(false)));
    expect(tree.root.findAll((n) => n.props.testID === 'content')).toHaveLength(0);
  });
});

describe('FadeIn and RotatingChevron', () => {
  it('render their content', async () => {
    const tree = await render(
      <FadeIn testID="fade">
        <Text testID="faded">Cheaper at Target</Text>
      </FadeIn>
    );
    expect(tree.root.findAll((n) => n.props.testID === 'faded').length).toBeGreaterThan(0);
    const chevron = await render(<RotatingChevron open color="#000" />);
    expect(chevron.toJSON()).toBeTruthy();
  });
});
