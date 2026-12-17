/**
 * The last 30 days of an item's tracked price (behind `price-tracking`):
 * a small line with the low and high, and a dashed line at the viewer's
 * alert price. Shows nothing until there are two reads to draw.
 */
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Line, Polyline } from 'react-native-svg';
import { useAppTheme } from '../../theme/ThemeContext';
import { PricePoint, PriceTrackingService, summarizePriceHistory } from '../../services/PriceTrackingService';
import { formatMoney } from '../../utils/price';
import { FadeIn } from '../common/Motion';

const WIDTH = 280;
const HEIGHT = 56;
const PAD = 4;

/** Points for the line, scaled to the chart, and the y of `target` (null when off the chart). */
export function chartPoints(points: PricePoint[], target: number | null) {
  const prices = points.map((p) => p.price);
  const low = Math.min(...prices, ...(target ? [target] : []));
  const high = Math.max(...prices, ...(target ? [target] : []));
  const span = high - low || 1;
  const y = (price: number) => PAD + (HEIGHT - 2 * PAD) * (1 - (price - low) / span);
  const step = (WIDTH - 2 * PAD) / Math.max(points.length - 1, 1);
  return {
    line: points.map((p, i) => `${(PAD + i * step).toFixed(1)},${y(p.price).toFixed(1)}`).join(' '),
    targetY: target ? y(target) : null,
  };
}

export function PriceHistoryCard({ itemId, target }: { itemId: string; target: number | null }) {
  const { colors } = useAppTheme();
  const [points, setPoints] = useState<PricePoint[] | null>(null);

  useEffect(() => {
    let live = true;
    PriceTrackingService.getPriceHistory(itemId).then((p) => live && setPoints(p));
    return () => {
      live = false;
    };
  }, [itemId]);

  const summary = points ? summarizePriceHistory(points) : null;
  if (!points || !summary) return null;
  const currency = summary.current.currency;
  const same = points.filter((p) => p.currency === currency);
  if (same.length < 2) return null;
  const { line, targetY } = chartPoints(same, target);

  return (
    <FadeIn style={styles.wrap}>
    <View style={[styles.card, { backgroundColor: colors.background }]} testID="price-history">
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.text }]}>Last 30 days</Text>
        <Text style={[styles.range, { color: colors.textDim }]}>
          Low {formatMoney(summary.lowest, currency)} · High {formatMoney(summary.highest, currency)}
        </Text>
      </View>
      <Svg width="100%" height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none">
        {targetY !== null && (
          <Line x1={0} x2={WIDTH} y1={targetY} y2={targetY} stroke={colors.textDim} strokeWidth={1} strokeDasharray="4 4" />
        )}
        <Polyline points={line} fill="none" stroke={colors.success} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      </Svg>
    </View>
    </FadeIn>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%' },
  card: { width: '100%', borderRadius: 12, padding: 12, marginBottom: 12 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8, gap: 8 },
  title: { fontSize: 13, fontWeight: '700' },
  range: { fontSize: 12, flexShrink: 1, textAlign: 'right' },
});
