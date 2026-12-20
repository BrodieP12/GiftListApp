import React from 'react';
import { Keyboard, Platform, StatusBar, Text, TextInput } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { KeyboardSafeView, keyboardTopInWindow, revealFocusedField, useKeyboardCover } from './KeyboardSafeView';

/** The listeners the component registered, by event name. */
let listeners: Record<string, (event: any) => void> = {};

beforeEach(() => {
  listeners = {};
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, fn: (e: any) => void) => {
    listeners[name] = fn;
    return { remove: () => { delete listeners[name]; } };
  }) as any);
  jest.spyOn(global, 'requestAnimationFrame').mockImplementation((cb: any) => { cb(0); return 0; });
});
afterEach(() => jest.restoreAllMocks());

const SHOW = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
const HIDE = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

/** A view that sits from y=100 to y=700 on screen. */
const fakeView = { current: { measureInWindow: (cb: any) => cb(0, 100, 400, 600) } } as any;

/** Shows the measured cover as text. */
const Probe = () => <Text testID="cover">{useKeyboardCover(fakeView)}</Text>;

function render() {
  let tree!: renderer.ReactTestRenderer;
  act(() => { tree = renderer.create(<Probe />); });
  return tree;
}
const padding = (tree: renderer.ReactTestRenderer) => {
  const cover = tree.root.find((n) => n.props.testID === 'cover' && n.type === Text).props.children;
  return cover > 0 ? cover : undefined;
};

describe('KeyboardSafeView', () => {
  it('pads by exactly the part the keyboard covers, and drops it when it closes', () => {
    const tree = render();
    expect(padding(tree)).toBeUndefined();
    act(() => listeners[SHOW]({ endCoordinates: { screenY: 450, height: 350 }, duration: 0 }));
    expect(padding(tree)).toBe(250);
    act(() => listeners[HIDE]({ duration: 0 }));
    expect(padding(tree)).toBeUndefined();
  });

  it('adds nothing when the system already made room', () => {
    const tree = render();
    act(() => listeners[SHOW]({ endCoordinates: { screenY: 760, height: 300 }, duration: 0 }));
    expect(padding(tree)).toBeUndefined();
  });

  it('measures the keyboard from below the status bar on Android, like measureInWindow', () => {
    const os = Platform.OS;
    const statusBar = StatusBar.currentHeight;
    try {
      Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
      (StatusBar as any).currentHeight = 48;
      expect(keyboardTopInWindow({ endCoordinates: { screenY: 500, height: 300 } } as any)).toBe(452);
      Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
      expect(keyboardTopInWindow({ endCoordinates: { screenY: 500, height: 300 } } as any)).toBe(500);
    } finally {
      Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
      (StatusBar as any).currentHeight = statusBar;
    }
  });

  it('renders its children', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => { tree = renderer.create(<KeyboardSafeView><Text>Hi</Text></KeyboardSafeView>); });
    expect(tree.root.findByType(Text).props.children).toBe('Hi');
  });

  it('stops listening once it’s gone', () => {
    const tree = render();
    act(() => tree.unmount());
    expect(listeners[SHOW]).toBeUndefined();
  });
});

describe('revealFocusedField', () => {
  it('scrolls a covered field up to just above the keyboard', () => {
    const scrollTo = jest.fn();
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue({
      measureInWindow: (cb: any) => cb(0, 500, 300, 40),
    } as any);
    revealFocusedField({ scrollTo } as any, 120, 480);
    // Field bottom 540 + 16 margin - keyboard top 480 = 76 more.
    expect(scrollTo).toHaveBeenCalledWith({ y: 196, animated: true });
  });

  it('leaves a field that is already in sight', () => {
    const scrollTo = jest.fn();
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue({
      measureInWindow: (cb: any) => cb(0, 200, 300, 40),
    } as any);
    revealFocusedField({ scrollTo } as any, 0, 480);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
