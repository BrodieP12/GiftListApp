/**
 * Under "Your gift" in the item sheet: the order behind a gift, found in a
 * forwarded email (email-tracking): "Walmart order · Shipped · Arrives Thu,
 * Dec 19", "Purchase verified", and the carrier's tracking link. Nothing when
 * no order is linked. Only ever shown to the person who reserved the gift.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { useAppTheme, ThemeColors } from '../../theme/ThemeContext';
import { arrivalLine, GiftOrder, OrderTrackingService, statusLabel } from '../../services/OrderTrackingService';
import { openItemLink } from '../../utils/url';

interface Props {
  itemId: string;
  /** The claim's stage, so the line reloads when it changes. */
  stage?: string;
}

export function GiftOrderLine({ itemId, stage }: Props) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [order, setOrder] = useState<GiftOrder | null>(null);

  useEffect(() => {
    let live = true;
    OrderTrackingService.forGift(itemId)
      .then(o => { if (live) setOrder(o); })
      .catch(() => { if (live) setOrder(null); });
    return () => { live = false; };
  }, [itemId, stage]);

  if (!order) return null;
  const arrival = order.status === 'delivered' ? null : arrivalLine(order);
  return (
    <View style={styles.box} testID="gift-order-line">
      <View style={styles.row}>
        <FontAwesome5 name="check-circle" size={13} color={colors.success} solid />
        <Text style={[styles.verified, { color: colors.success }]}>Purchase verified</Text>
      </View>
      <Text style={styles.text}>
        {[`${order.retailer} order`, statusLabel(order.status), arrival].filter(Boolean).join(' · ')}
      </Text>
      {order.trackingUrl && order.status !== 'delivered' && (
        <TouchableOpacity onPress={() => openItemLink(order.trackingUrl, { toolbarColor: colors.card })} accessibilityRole="link">
          <Text style={styles.link}>Track{order.carrier ? ` on ${order.carrier}` : ''}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  box: { marginTop: 10, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, gap: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  verified: { fontSize: 13, fontWeight: '700' },
  text: { fontSize: 14, color: colors.text },
  link: { fontSize: 14, fontWeight: '700', color: colors.primary, marginTop: 2 },
});
