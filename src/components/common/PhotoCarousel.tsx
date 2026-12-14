/**
 * PhotoCarousel.tsx
 *
 * Swipeable row of an item's photos, one at a time, with dots underneath
 * when there is more than one. Used by the item detail sheet (and its
 * full-screen view) and by the item form, which draws its own buttons over
 * the current photo through `renderOverlay`.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  FlatList, Image, ImageResizeMode, LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent,
  Pressable, StyleProp, StyleSheet, View, ViewStyle,
} from 'react-native';
import { useAppTheme } from '../../theme/ThemeContext';

/** Props for {@link PhotoCarousel}. */
interface PhotoCarouselProps {
  /** Photo URIs, in order. */
  uris: string[];
  /** Height of each photo; the width fills the carousel. */
  height: number;
  /** How each photo fits its frame. Defaults to `cover`. */
  resizeMode?: ImageResizeMode;
  /** Photo shown first. */
  initialIndex?: number;
  /** When this changes, the carousel scrolls to that photo (e.g. one just added). */
  focusIndex?: number;
  /** Called with the photo's index when one is tapped. */
  onPressPhoto?: (index: number) => void;
  /** Called when the user swipes to another photo. */
  onIndexChange?: (index: number) => void;
  /** Drawn over the current photo, e.g. remove buttons. */
  renderOverlay?: (index: number) => React.ReactNode;
  /** Colour of the dot for the current photo; defaults to the theme's primary. */
  activeDotColor?: string;
  style?: StyleProp<ViewStyle>;
  /** Spoken before "photo 2 of 4". */
  accessibilityLabel?: string;
}

/** Swipeable photos with page dots. Renders nothing for no photos. */
export const PhotoCarousel = ({
  uris, height, resizeMode = 'cover', initialIndex = 0, focusIndex, onPressPhoto, onIndexChange, renderOverlay,
  activeDotColor, style, accessibilityLabel = 'Photo',
}: PhotoCarouselProps) => {
  const { colors } = useAppTheme();
  const [width, setWidth] = useState(0);
  const [index, setIndex] = useState(initialIndex);
  const listRef = useRef<FlatList<string>>(null);

  // Keep the index on a photo that exists when photos are removed.
  const safeIndex = Math.min(index, Math.max(uris.length - 1, 0));
  useEffect(() => {
    if (safeIndex !== index) {
      setIndex(safeIndex);
      onIndexChange?.(safeIndex);
    }
  }, [safeIndex, index, onIndexChange]);

  useEffect(() => {
    if (focusIndex === undefined || focusIndex < 0 || focusIndex >= uris.length) return;
    setIndex(focusIndex);
    // The list may not be laid out yet; initialScrollIndex covers that case.
    try {
      listRef.current?.scrollToIndex({ index: focusIndex, animated: true });
    } catch {
      // Not laid out yet.
    }
    // Only when asked to focus, not on every change to the photos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusIndex]);

  if (uris.length === 0) return null;

  const handleLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);

  const handleScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!width) return;
    const next = Math.round(e.nativeEvent.contentOffset.x / width);
    if (next !== index) {
      setIndex(next);
      onIndexChange?.(next);
    }
  };

  return (
    <View style={style} onLayout={handleLayout}>
      <View style={{ height }}>
        {width > 0 && (
          <FlatList
            ref={listRef}
            data={uris}
            keyExtractor={(uri, i) => `${i}:${uri}`}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            initialScrollIndex={Math.min(focusIndex ?? initialIndex, uris.length - 1)}
            getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
            onMomentumScrollEnd={handleScrollEnd}
            renderItem={({ item, index: i }) => (
              <Pressable
                onPress={onPressPhoto ? () => onPressPhoto(i) : undefined}
                disabled={!onPressPhoto}
                accessibilityRole={onPressPhoto ? 'imagebutton' : 'image'}
                accessibilityLabel={`${accessibilityLabel} ${i + 1} of ${uris.length}`}
              >
                <Image source={{ uri: item }} style={{ width, height }} resizeMode={resizeMode} />
              </Pressable>
            )}
          />
        )}
        {renderOverlay ? (
          <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
            {renderOverlay(safeIndex)}
          </View>
        ) : null}
      </View>
      {uris.length > 1 && (
        <View style={styles.dots} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {uris.map((uri, i) => (
            <View
              key={`${i}:${uri}`}
              style={[
                styles.dot,
                { backgroundColor: i === safeIndex ? activeDotColor ?? colors.primary : colors.border },
              ]}
            />
          ))}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  dots: { flexDirection: 'row', justifyContent: 'center', marginTop: 8, gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4 },
});
