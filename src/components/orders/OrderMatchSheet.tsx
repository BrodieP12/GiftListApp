/**
 * "Are any of these gifts?" One order from a forwarded email, with each item:
 * confirm a suggested gift, say it's not a gift, or pick the gift it's for.
 * Only gifts the person confirms (or that matched clearly) are changed.
 */
import React, { useMemo, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useAppTheme, ThemeColors } from '../../theme/ThemeContext';
import {
  arrivalLine, OrderItem, OrderTrackingService, PickableGift, TrackedOrder,
} from '../../services/OrderTrackingService';
import { posthog } from '../../config/posthog';

interface Props {
  order: TrackedOrder | null;
  gifts: PickableGift[];
  onClose: () => void;
  /** After any change, to reload. */
  onChanged: () => void;
}

const money = (n: number | null) => (n === null ? null : `$${n.toFixed(2).replace(/\.00$/, '')}`);

function hint(item: OrderItem): string {
  if (item.gift && item.match === 'linked') return `For ${item.gift.forName} · ${item.gift.listTitle}`;
  if (item.gift && item.match === 'suggested') return `Looks like ${item.gift.name} on ${item.gift.listTitle}`;
  if (item.match === 'dismissed') return 'Not a gift';
  return 'Not matched to a gift';
}

export function OrderMatchSheet({ order, gifts, onClose, onChanged }: Props) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [picking, setPicking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<void>, event: string) => {
    setBusy(true);
    try {
      await work();
      posthog?.capture(event);
      setPicking(null);
      onChanged();
    } catch (err) {
      Alert.alert('Something went wrong', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = () =>
    Alert.alert('Remove this order?', 'It’s taken off Deliveries. Gifts already marked bought stay that way.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => order && run(() => OrderTrackingService.removeOrder(order.id), 'order_removed').then(onClose),
      },
    ]);

  const sub = order
    ? [order.orderNumber ? `Order #${order.orderNumber}` : null, arrivalLine(order)].filter(Boolean).join(' · ')
    : '';

  return (
    <Modal visible={!!order} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={styles.sheet} testID="order-match-sheet">
        {order && (
          <ScrollView>
            <View style={styles.header}>
              <View style={styles.tile}>
                <Text style={styles.tileText}>{order.retailer.charAt(0).toUpperCase()}</Text>
              </View>
              <View style={styles.flex}>
                <Text style={styles.title}>{order.retailer}</Text>
                {!!sub && <Text style={styles.dim}>{sub}</Text>}
              </View>
            </View>
            <Text style={[styles.body, styles.gap]}>Are any of these gifts? We only update gifts you confirm.</Text>

            {order.items.map(item => (
              <View key={item.id} style={styles.item} testID={`order-item-${item.id}`}>
                <View style={styles.row}>
                  <Text style={[styles.itemName, styles.flex]}>{item.name}</Text>
                  {money(item.price) && <Text style={styles.dim}>{money(item.price)}</Text>}
                </View>
                <Text style={[styles.dim, item.match === 'suggested' && { color: colors.primary }]}>{hint(item)}</Text>

                {item.match === 'suggested' && item.gift && (
                  <View style={styles.row}>
                    <TouchableOpacity
                      style={[styles.button, { backgroundColor: colors.primary }]}
                      disabled={busy}
                      onPress={() => run(() => OrderTrackingService.link(item.id, item.gift!.itemId), 'order_match_confirmed')}
                      accessibilityRole="button"
                      testID={`order-item-yes-${item.id}`}
                    >
                      <Text style={[styles.buttonText, { color: colors.onPrimary }]}>Yes, mark bought</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.button, styles.outline]}
                      disabled={busy}
                      onPress={() => run(() => OrderTrackingService.dismiss(item.id), 'order_match_dismissed')}
                      accessibilityRole="button"
                      testID={`order-item-no-${item.id}`}
                    >
                      <Text style={[styles.buttonText, { color: colors.text }]}>Not a gift</Text>
                    </TouchableOpacity>
                  </View>
                )}

                {(item.match === 'none' || item.match === 'dismissed') && gifts.length > 0 && (
                  picking === item.id ? (
                    <View style={styles.picker}>
                      {gifts.map(g => (
                        <TouchableOpacity
                          key={g.itemId}
                          style={styles.pick}
                          disabled={busy}
                          onPress={() => run(() => OrderTrackingService.link(item.id, g.itemId), 'order_match_picked')}
                          accessibilityRole="button"
                          testID={`order-pick-${g.itemId}`}
                        >
                          <Text style={styles.itemName}>{g.name}</Text>
                          <Text style={styles.dim}>For {g.forName} · {g.listTitle}</Text>
                        </TouchableOpacity>
                      ))}
                      <TouchableOpacity onPress={() => setPicking(null)} accessibilityRole="button">
                        <Text style={styles.link}>Cancel</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <TouchableOpacity onPress={() => setPicking(item.id)} accessibilityRole="button" testID={`order-item-pick-${item.id}`}>
                      <Text style={[styles.link, styles.top8]}>Pick a gift</Text>
                    </TouchableOpacity>
                  )
                )}
              </View>
            ))}

            <Text style={[styles.dim, styles.gap]}>
              The email itself was deleted after reading. Only the order details above are kept.
            </Text>
            <View style={styles.footer}>
              <TouchableOpacity onPress={remove} accessibilityRole="button">
                <Text style={[styles.link, { color: colors.danger }]}>Remove order</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={onClose} accessibilityRole="button" testID="order-match-done">
                <Text style={styles.link}>Done</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    backgroundColor: colors.background, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 18,
    paddingBottom: 32, maxHeight: '85%',
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  tile: {
    width: 40, height: 40, borderRadius: 10, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border,
    alignItems: 'center', justifyContent: 'center',
  },
  tileText: { fontSize: 18, fontWeight: '800', color: colors.text },
  title: { fontSize: 18, fontWeight: '700', color: colors.text },
  body: { fontSize: 15, color: colors.text },
  dim: { fontSize: 13, color: colors.textDim, marginTop: 2 },
  gap: { marginVertical: 12 },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  item: { backgroundColor: colors.card, borderRadius: 12, borderWidth: 1, borderColor: colors.border, padding: 12, marginBottom: 10 },
  itemName: { fontSize: 15, fontWeight: '600', color: colors.text },
  button: { borderRadius: 10, paddingVertical: 9, paddingHorizontal: 14 },
  outline: { borderWidth: 1, borderColor: colors.border },
  buttonText: { fontSize: 14, fontWeight: '700' },
  picker: { marginTop: 8, gap: 4 },
  pick: { paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  link: { fontSize: 14, fontWeight: '700', color: colors.primary },
  top8: { marginTop: 8 },
  footer: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
});

