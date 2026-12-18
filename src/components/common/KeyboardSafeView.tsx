import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardEvent,
  LayoutAnimation,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  ScrollView,
  ScrollViewProps,
  StyleProp,
  TextInput,
  View,
  ViewProps,
  ViewStyle,
} from 'react-native';

/**
 * Keeps text fields above the on-screen keyboard.
 *
 * Android apps built with Expo SDK 54 draw edge to edge, so the system no
 * longer shrinks the window when the keyboard opens, and React Native's
 * `KeyboardAvoidingView` needs a hand-tuned offset for every header and tab
 * bar. Instead, these measure where the view actually sits on screen and pad
 * its bottom by exactly the part the keyboard covers, on both platforms. If
 * the system did resize the window, nothing is covered and nothing is added.
 *
 * - `KeyboardSafeView`: for screens with a fixed input at the bottom, such as
 *   a chat composer, or a pop-up sheet with fields.
 * - `KeyboardSafeScrollView`: for forms in a scroll view; it also scrolls the
 *   focused field into sight when the keyboard opens.
 */

/** Space kept between a focused field and the top of the keyboard. */
const FIELD_MARGIN = 16;

const SHOW_EVENT = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
const HIDE_EVENT = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

/** Animates the next layout change on iOS, where the keyboard slides in time with it. */
const animateWithKeyboard = (event?: KeyboardEvent) => {
  if (Platform.OS !== 'ios') return;
  LayoutAnimation.configureNext({
    duration: event?.duration || 250,
    update: { type: LayoutAnimation.Types.keyboard },
  });
};

/**
 * How much of `ref`'s view the keyboard covers, kept up to date; plus a
 * callback that runs once the padding for a newly shown keyboard is in place.
 */
export const useKeyboardCover = (
  ref: React.RefObject<View | null>,
  onShown?: (keyboardTop: number) => void
): number => {
  const [cover, setCover] = useState(0);
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;

  useEffect(() => {
    const show = Keyboard.addListener(SHOW_EVENT, (event: KeyboardEvent) => {
      const keyboardTop = event.endCoordinates.screenY;
      const node = ref.current;
      if (!node) return;
      node.measureInWindow((_x, y, _width, height) => {
        // The view's own size doesn't change with its padding, so this is stable.
        const next = Math.max(0, Math.round(y + height - keyboardTop));
        animateWithKeyboard(event);
        setCover(next);
        // Let the padding lay out before anything scrolls.
        requestAnimationFrame(() => onShownRef.current?.(keyboardTop));
      });
    });
    const hide = Keyboard.addListener(HIDE_EVENT, (event: KeyboardEvent) => {
      animateWithKeyboard(event);
      setCover(0);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, [ref]);

  return cover;
};

/**
 * A view whose bottom edge moves up above the keyboard while it's open.
 * Other view props pass through, so it can sit inside a Touchable.
 */
export const KeyboardSafeView = ({ style, children, ...props }: ViewProps) => {
  const ref = useRef<View>(null);
  const cover = useKeyboardCover(ref);
  return (
    <View ref={ref} {...props} style={[{ flex: 1 }, style, cover > 0 && { paddingBottom: cover }]}>
      {children}
    </View>
  );
};

/**
 * Scrolls `scroll` so the focused text field sits above `keyboardTop`.
 * Exported for tests.
 */
export const revealFocusedField = (
  scroll: ScrollView | null,
  scrollY: number,
  keyboardTop: number
) => {
  const field = TextInput.State.currentlyFocusedInput() as unknown as View | null;
  if (!scroll || !field || typeof field.measureInWindow !== 'function') return;
  field.measureInWindow((_x, y, _width, height) => {
    const overlap = y + height + FIELD_MARGIN - keyboardTop;
    if (overlap > 0) scroll.scrollTo({ y: scrollY + overlap, animated: true });
  });
};

/** A scroll view that keeps the focused field above the keyboard. */
export const KeyboardSafeScrollView = forwardRef<ScrollView, ScrollViewProps & { containerStyle?: StyleProp<ViewStyle> }>(
  ({ containerStyle, onScroll, children, ...props }, forwardedRef) => {
    const containerRef = useRef<View>(null);
    const scrollRef = useRef<ScrollView>(null);
    const scrollY = useRef(0);
    useImperativeHandle(forwardedRef, () => scrollRef.current as ScrollView);

    const onShown = useCallback((keyboardTop: number) => {
      revealFocusedField(scrollRef.current, scrollY.current, keyboardTop);
    }, []);
    const cover = useKeyboardCover(containerRef, onShown);

    const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollY.current = event.nativeEvent.contentOffset.y;
      onScroll?.(event);
    };

    return (
      <View ref={containerRef} style={[{ flex: 1 }, containerStyle, cover > 0 && { paddingBottom: cover }]}>
        <ScrollView
          ref={scrollRef}
          keyboardShouldPersistTaps="handled"
          scrollEventThrottle={32}
          {...props}
          onScroll={handleScroll}
        >
          {children}
        </ScrollView>
      </View>
    );
  }
);
KeyboardSafeScrollView.displayName = 'KeyboardSafeScrollView';
