import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TextStyle, StyleProp } from 'react-native';
import { useAppTheme } from '../../theme/ThemeContext';
import { describeAllowance, SearchAllowance, SearchAllowanceService } from '../../services/SearchAllowanceService';

interface Props {
  /** Change this after a search to load the new count. */
  refreshKey?: unknown;
  style?: StyleProp<TextStyle>;
  /** Shown instead while the allowance hasn't loaded (or couldn't be). */
  fallback?: string;
}

/**
 * One muted line with what's left of today's online searches, e.g.
 * "18 of 20 online searches left today". Shows nothing (or `fallback`)
 * until it has loaded, or if it can't be loaded.
 */
export function SearchAllowanceNote({ refreshKey, style, fallback }: Props) {
  const { colors } = useAppTheme();
  const [allowance, setAllowance] = useState<SearchAllowance | null>(null);

  useEffect(() => {
    let active = true;
    SearchAllowanceService.getAllowance()
      .then((found) => {
        if (active) setAllowance(found);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [refreshKey]);

  const text = allowance ? describeAllowance(allowance) : fallback;
  if (!text) return null;
  return (
    <Text style={[styles.note, { color: colors.textDim }, style]} testID="search-allowance">
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  note: { fontSize: 12, marginTop: 6 },
});
