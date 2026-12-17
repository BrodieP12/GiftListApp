/**
 * Deliveries (Settings › Deliveries, behind `email-tracking`): the gifts the
 * person bought, from the order and shipping emails they forwarded, with when
 * each arrives. Orders that may include a gift wait at the top for a look.
 * Set up through the gear (OrderEmailScreen).
 */
import React, { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import { useAuth } from '../hooks/useAuth';
import {
  arrivalLine, Deliveries, giftItems, isOnTheWay, needsALook, OrderItem, OrderTrackingService, statusLabel,
  TrackedOrder, TrackingStatus, trackingStep,
} from '../services/OrderTrackingService';
import { OrderMatchSheet } from '../components/orders/OrderMatchSheet';
import { openItemLink } from '../utils/url';
import { CrashLogger } from '../services/LoggingService';

/** Delivered orders stay on the screen this long. */
const DELIVERED_DAYS = 30;

export function DeliveriesScreen() {
  const navigation = useNavigation<any>();
  const { user } = useAuth();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const isMinor = user?.minorProtection?.isMinor ?? false;

  const [status, setStatus] = useState<TrackingStatus | null>(null);
  const [data, setData] = useState<Deliveries>({ orders: [], gifts: [] });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [openOrderId, setOpenOrderId] = useState<string | null>(null);

  useLayoutEffect(() => {
    if (isMinor) return;
    navigation.setOptions({
      headerRight: () => (
        <TouchableOpacity
          onPress={() => navigation.navigate('OrderEmail')}
          style={styles.headerButton}
          accessibilityRole="button"
          accessibilityLabel="Email settings"
          testID="deliveries-settings"
        >
          <FontAwesome5 name="cog" size={18} color={colors.primary} />
        </TouchableOpacity>
      ),
    });
  }, [navigation, colors, styles, isMinor]);

  const load = useCallback(async () => {
    if (isMinor) {
      setLoading(false);
      return;
    }
    try {
      const s = await OrderTrackingService.status();
      setStatus(s);
      setData(s ? await OrderTrackingService.deliveries() : { orders: [], gifts: [] });
    } catch (err) {
      CrashLogger.error(err, 'DeliveriesScreen.load');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [isMinor]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const cutoff = Date.now() - DELIVERED_DAYS * 86_400_000;
  const toLook = data.orders.filter(needsALook);
  const onTheWay = data.orders.filter(o => isOnTheWay(o) && giftItems(o).length > 0);
  const delivered = data.orders.filter(
    o => o.status === 'delivered' && giftItems(o).length > 0 && new Date(o.deliveredAt ?? o.updatedAt).getTime() > cutoff
  );
  const other = data.orders.filter(o => !needsALook(o) && giftItems(o).length === 0);
  const openOrder = data.orders.find(o => o.id === openOrderId) ?? null;

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (isMinor) {
    return (
      <View style={styles.center}>
        <Text style={[styles.dim, styles.centerText]}>Deliveries aren’t available on this account.</Text>
      </View>
    );
  }

  if (!status) {
    return (
      <View style={styles.center} testID="deliveries-off">
        <FontAwesome5 name="shipping-fast" size={36} color={colors.primary} />
        <Text style={styles.title}>See when your gifts arrive</Text>
        <Text style={[styles.body, styles.centerText]}>
          Forward order emails to your own GiftList address, and the gifts you reserved are marked bought and tracked
          here.
        </Text>
        <TouchableOpacity
          style={[styles.primary, { backgroundColor: colors.primary }]}
          onPress={() => navigation.navigate('OrderEmail')}
          accessibilityRole="button"
          testID="deliveries-set-up"
        >
          <Text style={[styles.primaryText, { color: colors.onPrimary }]}>Set up</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const giftRow = (order: TrackedOrder, item: OrderItem, showSteps: boolean) => {
    const arrival = arrivalLine(order);
    const step = trackingStep(order.status);
    return (
      <TouchableOpacity
        key={item.id}
        style={styles.card}
        onPress={() => setOpenOrderId(order.id)}
        accessibilityRole="button"
        testID={`delivery-${item.id}`}
      >
        <Text style={styles.itemName}>{item.gift?.name ?? item.name}</Text>
        <Text style={styles.dim}>
          for {item.gift?.listTitle || item.gift?.forName} · {order.retailer}
        </Text>
        {arrival && (
          <Text style={[styles.arrival, order.status === 'delivered' && { color: colors.success }]}>{arrival}</Text>
        )}
        {showSteps && (
          <View style={styles.steps}>
            {[order.status === 'ordered' ? 'Ordered' : statusLabel('shipped') + (order.carrier ? ` · ${order.carrier}` : ''),
              'Out for delivery', 'Delivered'].map((label, i) => (
              <View key={label} style={styles.stepCol}>
                <View style={[styles.stepBar, { backgroundColor: i <= step ? colors.primary : colors.border }]} />
                <Text style={[styles.stepLabel, i === step && { color: colors.text, fontWeight: '700' }]} numberOfLines={1}>
                  {label}
                </Text>
              </View>
            ))}
          </View>
        )}
        {showSteps && order.trackingUrl && (
          <TouchableOpacity
            onPress={() => openItemLink(order.trackingUrl, { toolbarColor: colors.card })}
            accessibilityRole="link"
          >
            <Text style={[styles.link, styles.top8]}>Track{order.carrier ? ` on ${order.carrier}` : ''}</Text>
          </TouchableOpacity>
        )}
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.flex}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
        testID="deliveries"
      >
        <Text style={styles.dim}>Gifts you’ve bought, from your forwarded emails</Text>

        {toLook.map(order => (
          <TouchableOpacity
            key={order.id}
            style={[styles.card, styles.lookCard, { borderColor: colors.primary }]}
            onPress={() => setOpenOrderId(order.id)}
            accessibilityRole="button"
            testID={`deliveries-look-${order.id}`}
          >
            <FontAwesome5 name="question-circle" size={18} color={colors.primary} />
            <View style={styles.flex}>
              <Text style={styles.itemName}>Is this order a gift?</Text>
              <Text style={styles.dim}>
                {order.retailer} · {order.items.length} {order.items.length === 1 ? 'item' : 'items'}
              </Text>
            </View>
            <FontAwesome5 name="chevron-right" size={12} color={colors.textDim} />
          </TouchableOpacity>
        ))}

        {onTheWay.length > 0 && <Text style={styles.heading}>On the way</Text>}
        {onTheWay.flatMap(o => giftItems(o).map(i => giftRow(o, i, true)))}

        {delivered.length > 0 && <Text style={styles.heading}>Delivered</Text>}
        {delivered.flatMap(o => giftItems(o).map(i => giftRow(o, i, false)))}

        {other.length > 0 && <Text style={styles.heading}>Other orders</Text>}
        {other.map(order => (
          <TouchableOpacity
            key={order.id}
            style={[styles.card, styles.otherRow]}
            onPress={() => setOpenOrderId(order.id)}
            accessibilityRole="button"
            testID={`deliveries-other-${order.id}`}
          >
            <View style={styles.flex}>
              <Text style={styles.itemName} numberOfLines={1}>{order.items[0]?.name ?? order.retailer}</Text>
              <Text style={styles.dim}>{order.retailer} · {statusLabel(order.status)} · no gift linked</Text>
            </View>
            <FontAwesome5 name="chevron-right" size={12} color={colors.textDim} />
          </TouchableOpacity>
        ))}

        {data.orders.length === 0 && (
          <View style={styles.empty} testID="deliveries-empty">
            <Text style={[styles.body, styles.centerText]}>No orders yet.</Text>
            <Text style={[styles.dim, styles.centerText]}>Forward an order email to {status.address}</Text>
          </View>
        )}

        {data.orders.length > 0 && (
          <Text style={[styles.dim, styles.footnote]}>
            Arrival dates come from the shop’s and carrier’s emails, so they update when a new email arrives.
          </Text>
        )}
      </ScrollView>

      <OrderMatchSheet
        order={openOrder}
        gifts={data.gifts}
        onClose={() => setOpenOrderId(null)}
        onChanged={load}
      />
    </View>
  );
}

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12, backgroundColor: colors.background },
  content: { padding: 16, paddingBottom: 48 },
  centerText: { textAlign: 'center' },
  title: { fontSize: 20, fontWeight: '700', color: colors.text },
  body: { fontSize: 15, lineHeight: 21, color: colors.text },
  dim: { fontSize: 13, color: colors.textDim, marginTop: 2 },
  heading: { fontSize: 13, fontWeight: '700', color: colors.textDim, textTransform: 'uppercase', marginTop: 18, marginBottom: 8 },
  card: { backgroundColor: colors.card, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: 14, marginTop: 10 },
  lookCard: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1.5 },
  otherRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  itemName: { fontSize: 15, fontWeight: '700', color: colors.text },
  arrival: { fontSize: 15, fontWeight: '700', color: colors.primary, marginTop: 8 },
  steps: { flexDirection: 'row', gap: 6, marginTop: 10 },
  stepCol: { flex: 1 },
  stepBar: { height: 4, borderRadius: 2 },
  stepLabel: { fontSize: 11, color: colors.textDim, marginTop: 4 },
  link: { fontSize: 14, fontWeight: '700', color: colors.primary },
  top8: { marginTop: 8 },
  empty: { alignItems: 'center', gap: 6, marginTop: 40 },
  footnote: { marginTop: 18, textAlign: 'center' },
  primary: { borderRadius: 12, paddingVertical: 14, paddingHorizontal: 40, marginTop: 8 },
  primaryText: { fontSize: 16, fontWeight: '700' },
  headerButton: { paddingHorizontal: 16, paddingVertical: 8 },
});
