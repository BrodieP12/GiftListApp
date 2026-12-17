import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { RetailerIconService } from '../../services/RetailerIconService';

interface Props {
  /** The shop's domain, e.g. "walmart.com"; null shows the plain link icon. */
  domain: string | null;
  size?: number;
  /** Colour of the plain link icon used until (or unless) the shop's icon loads. */
  fallbackColor: string;
  /** Ask the server for the icon; off shows only the plain link icon. */
  enabled?: boolean;
}

/**
 * A shop's icon, so people can see where a link goes before they tap it.
 * Shows the plain link icon while loading, when the shop has none, or if
 * the image fails.
 */
export function RetailerIcon({ domain, size = 14, fallbackColor, enabled = true }: Props) {
  const icon = useSyncExternalStore(RetailerIconService.subscribe, () =>
    domain && enabled ? RetailerIconService.peek(domain) : null
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (enabled) RetailerIconService.request(domain);
  }, [domain, enabled]);
  useEffect(() => setFailed(false), [icon]);

  if (!icon || failed) {
    return (
      <View style={[styles.box, { width: size, height: size }]} testID="retailer-icon-fallback">
        <FontAwesome5 name="link" size={size * 0.8} color={fallbackColor} />
      </View>
    );
  }
  return (
    <Image
      testID="retailer-icon"
      source={{ uri: icon }}
      style={{ width: size, height: size, borderRadius: size * 0.22 }}
      onError={() => setFailed(true)}
      accessibilityIgnoresInvertColors
    />
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center' },
});
