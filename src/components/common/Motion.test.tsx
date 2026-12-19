import React from 'react';
import { AccessibilityInfo, Animated, Text, View } from 'react-native';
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

const shown = (tree: ReactTestRenderer) => tree.root.findAll((n) => n.props.testID === 'content').length > 0;

describe('Reveal', () => {
  it('shows content that is visible from the start without animating', async () => {
    const tree = await render(panel(true));
    expect(tree.root.findAll((n) => n.props.testID === 'content').length).toBeGreaterThan(0);
    expect(flatStyle(tree).height).toBeUndefined();
  });

  it('opens at its natural height without waiting for a size', async () => {
    // Seen on Android: the list's Filter panel turned "open" but stayed at
    // zero height, so the filter options never showed.
    const tree = await render(panel(false));
    await act(async () => tree.update(panel(true)));
    // No layOut() and no timers run: it's never held at a fixed height.
    expect(shown(tree)).toBe(true);
    expect(flatStyle(tree).height).toBeUndefined();
    expect(flatStyle(tree).overflow).toBeUndefined();
    act(() => jest.advanceTimersByTime(1000));
    expect(flatStyle(tree)).toEqual({});
  });

  it('ends fully open even if the fade never reports finishing', async () => {
    const tree = await render(panel(false));
    jest.spyOn(Animated, 'timing').mockReturnValue({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() } as any);
    await act(async () => tree.update(panel(true)));
    act(() => jest.advanceTimersByTime(1000));
    expect(flatStyle(tree)).toEqual({});
  });

  it('renders nothing while hidden', async () => {
    const tree = await render(panel(false));
    expect(shown(tree)).toBe(false);
  });

  it('opens again after closing', async () => {
    const tree = await render(panel(true));
    layOut(tree, 120);
    await act(async () => tree.update(panel(false)));
    act(() => jest.advanceTimersByTime(1000));
    expect(shown(tree)).toBe(false);
    await act(async () => tree.update(panel(true)));
    expect(shown(tree)).toBe(true);
    expect(flatStyle(tree).height).toBeUndefined();
  });

  it('keeps content until it has slid shut', async () => {
    const tree = await render(panel(true));
    layOut(tree, 120);
    await act(async () => tree.update(panel(false)));
    expect(tree.root.findAll((n) => n.props.testID === 'content').length).toBeGreaterThan(0);
    // Sliding shut from its measured height.
    expect(flatStyle(tree).height).toBeDefined();
    expect(flatStyle(tree).overflow).toBe('hidden');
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
