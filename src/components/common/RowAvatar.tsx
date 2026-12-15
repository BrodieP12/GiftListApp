/**
 * RowAvatar.tsx
 *
 * The small round avatar at the start of a person's row in lists such as
 * Friends and Messages: their profile photo when they have one (and it
 * loads), otherwise the first letter of their name.
 */
import React, { useEffect, useState } from 'react';
import { Image, ImageStyle, StyleProp, Text, TextStyle, View, ViewStyle } from 'react-native';

/** Props for {@link RowAvatar}. */
interface RowAvatarProps {
  /** The person's profile photo, if any. */
  photoURL?: string | null;
  /** The name shown in the row; its first letter is the fallback. */
  name: string;
  /** The circle: size, radius and background (the photo takes size and radius). */
  style: StyleProp<ViewStyle>;
  /** The fallback letter's text style. */
  textStyle: StyleProp<TextStyle>;
}

/** A person's photo, or the first letter of their name in a circle. */
export const RowAvatar = ({ photoURL, name, style, textStyle }: RowAvatarProps) => {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [photoURL]);

  if (photoURL && !failed) {
    return (
      <Image
        source={{ uri: photoURL }}
        style={style as StyleProp<ImageStyle>}
        onError={() => setFailed(true)}
        accessibilityIgnoresInvertColors
      />
    );
  }
  return (
    <View style={style}>
      <Text style={textStyle}>{name.charAt(0).toUpperCase()}</Text>
    </View>
  );
};
