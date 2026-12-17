/**
 * "Watch price" for people buying an item (behind `price-tracking`): a row
 * in the item sheet, and a small sheet to choose the price to be told at.
 * Alerts are private: the list owner never sees who is watching what.
 */
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput,
  TouchableOpacity, View,
} from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { useAppTheme } from '../../theme/ThemeContext';
import { PriceAlert, PriceTrackingService } from '../../services/PriceTrackingService';
import { formatMoney, parsePriceInput } from '../../utils/price';
import { posthog } from '../../config/posthog';
import { CrashLogger } from '../../services/LoggingService';

/** Quick choices in the sheet: this much below the current price. */
export const PERCENT_OFF = [5, 10, 15] as const;

/** `percent` off `price`, rounded down to cents. */
export function percentOff(price: number, percent: number): number {
  return Math.floor(price * (100 - percent)) / 100;
}

interface RowProps {
  itemId: string;
  itemName: string;
  /** The price now (tracked, else the owner's), to suggest targets from. */
  currentPrice: number | null;
  /** Tells the sheet's chart about the alert price. */
  onAlertChange?: (alert: PriceAlert | null) => void;
}

/** The row in the item sheet: "Watch price", or "Watching price" with the alert price. */
export function WatchPriceRow({ itemId, itemName, currentPrice, onAlertChange }: RowProps) {
  const { colors } = useAppTheme();
  const [alert, setAlert] = useState<PriceAlert | null | undefined>(undefined);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    PriceTrackingService.getMyAlert(itemId)
      .then((a) => {
        if (!live) return;
        setAlert(a);
        onAlertChange?.(a);
      })
      .catch(() => live && setAlert(null));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);

  if (alert === undefined) return null;
  const watching = Boolean(alert?.isActive);
  const changed = (next: PriceAlert | null) => {
    setAlert(next);
    onAlertChange?.(next);
  };

  return (
    <>
      <TouchableOpacity
        style={[styles.row, { borderColor: colors.border }]}
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        testID="watch-price"
      >
        <FontAwesome5 name="bell" solid={watching} size={15} color={watching ? colors.primary : colors.textDim} style={styles.rowIcon} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.rowTitle, { color: colors.text }]}>{watching ? 'Watching price' : 'Watch price'}</Text>
          <Text style={[styles.rowSub, { color: colors.textDim }]}>
            {watching && alert
              ? `Alert at ${formatMoney(alert.targetPrice)} or less · only you can see this`
              : 'Get a notification if it gets cheaper'}
          </Text>
        </View>
        <FontAwesome5 name="chevron-right" size={12} color={colors.textDim} />
      </TouchableOpacity>
      <WatchPriceSheet
        visible={open}
        itemId={itemId}
        itemName={itemName}
        currentPrice={currentPrice}
        alert={watching ? alert ?? null : null}
        onClose={() => setOpen(false)}
        onChanged={changed}
      />
    </>
  );
}

interface SheetProps {
  visible: boolean;
  itemId: string;
  itemName: string;
  currentPrice: number | null;
  alert: PriceAlert | null;
  onClose: () => void;
  onChanged: (alert: PriceAlert | null) => void;
}

export function WatchPriceSheet({ visible, itemId, itemName, currentPrice, alert, onClose, onChanged }: SheetProps) {
  const { colors } = useAppTheme();
  const suggested = currentPrice ? percentOff(currentPrice, 10) : null;
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    const start = alert?.targetPrice ?? suggested;
    setText(start ? start.toFixed(2) : '');
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const save = async () => {
    const parsed = parsePriceInput(text);
    if (!parsed.ok || parsed.value === null || parsed.value <= 0) {
      setError(parsed.ok ? 'Enter a price above zero.' : parsed.message);
      return;
    }
    setSaving(true);
    try {
      const saved = await PriceTrackingService.watchPrice(itemId, parsed.value);
      posthog?.capture(alert ? 'price_alert_changed' : 'price_alert_created', {
        below_current: currentPrice ? parsed.value < currentPrice : null,
      });
      onChanged(saved);
      onClose();
    } catch (e) {
      CrashLogger.error(e, 'WatchPriceSheet.save');
      setError('Could not save. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const stop = async () => {
    setSaving(true);
    try {
      await PriceTrackingService.stopWatching(itemId);
      posthog?.capture('price_alert_removed');
      onChanged(null);
      onClose();
    } catch (e) {
      CrashLogger.error(e, 'WatchPriceSheet.stop');
      setError('Could not stop watching. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={[styles.backdrop, { backgroundColor: colors.overlay }]} onPress={onClose} />
        <View style={[styles.sheet, { backgroundColor: colors.card }]} testID="watch-price-sheet">
          <Text style={[styles.title, { color: colors.text }]}>Watch a price</Text>
          <Text style={[styles.itemName, { color: colors.textDim }]} numberOfLines={1}>
            {itemName}
            {currentPrice ? ` · now ${formatMoney(currentPrice)}` : ''}
          </Text>

          <Text style={[styles.label, { color: colors.text }]}>Tell me when it's at or below</Text>
          <View style={[styles.inputWrap, { backgroundColor: colors.surfaceMuted }]}>
            <Text style={[styles.currency, { color: colors.textDim }]}>$</Text>
            <TextInput
              value={text}
              onChangeText={(t) => {
                setText(t);
                setError(null);
              }}
              keyboardType="decimal-pad"
              style={[styles.input, { color: colors.text }]}
              accessibilityLabel="Your alert price"
              placeholder="0.00"
              placeholderTextColor={colors.placeholder}
              testID="watch-price-input"
            />
          </View>
          {currentPrice ? (
            <View style={styles.chips}>
              {PERCENT_OFF.map((p) => {
                const value = percentOff(currentPrice, p).toFixed(2);
                const selected = text === value;
                return (
                  <TouchableOpacity
                    key={p}
                    onPress={() => setText(value)}
                    style={[styles.chip, { borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.primary : colors.card }]}
                    accessibilityRole="button"
                    testID={`watch-price-${p}`}
                  >
                    <Text style={{ color: selected ? colors.onPrimary : colors.text, fontWeight: '600', fontSize: 13 }}>{p}% off</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : null}
          {error && <Text style={[styles.error, { color: colors.dangerText }]}>{error}</Text>}

          <View style={styles.privacy}>
            <FontAwesome5 name="lock" size={11} color={colors.textDim} style={{ marginRight: 6 }} />
            <Text style={[styles.privacyText, { color: colors.textDim }]}>Only you can see this. The list owner won't know you're watching.</Text>
          </View>

          <TouchableOpacity
            style={[styles.primary, { backgroundColor: colors.primary, opacity: saving ? 0.6 : 1 }]}
            onPress={save}
            disabled={saving}
            accessibilityRole="button"
            testID="watch-price-save"
          >
            {saving ? <ActivityIndicator color={colors.onPrimary} /> : (
              <Text style={[styles.primaryText, { color: colors.onPrimary }]}>{alert ? 'Save' : 'Notify me'}</Text>
            )}
          </TouchableOpacity>
          {alert && (
            <TouchableOpacity style={styles.secondary} onPress={stop} disabled={saving} accessibilityRole="button" testID="watch-price-stop">
              <Text style={[styles.secondaryText, { color: colors.danger }]}>Stop watching</Text>
            </TouchableOpacity>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  row: { width: '100%', flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12 },
  rowIcon: { marginRight: 12, width: 18, textAlign: 'center' },
  rowTitle: { fontSize: 15, fontWeight: '600' },
  rowSub: { fontSize: 12, marginTop: 2 },
  backdrop: { flex: 1 },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 32 },
  title: { fontSize: 18, fontWeight: '700' },
  itemName: { fontSize: 13, marginTop: 2, marginBottom: 16 },
  label: { fontSize: 14, fontWeight: '600', marginBottom: 8 },
  inputWrap: { flexDirection: 'row', alignItems: 'center', borderRadius: 10, paddingHorizontal: 12 },
  currency: { fontSize: 18, marginRight: 4 },
  input: { flex: 1, fontSize: 18, paddingVertical: 10 },
  chips: { flexDirection: 'row', gap: 8, marginTop: 10 },
  chip: { borderWidth: 1, borderRadius: 16, paddingVertical: 6, paddingHorizontal: 12 },
  error: { fontSize: 13, marginTop: 8 },
  privacy: { flexDirection: 'row', alignItems: 'center', marginTop: 14, marginBottom: 16 },
  privacyText: { fontSize: 12, flex: 1 },
  primary: { borderRadius: 10, paddingVertical: 14, alignItems: 'center' },
  primaryText: { fontWeight: '700', fontSize: 16 },
  secondary: { paddingVertical: 12, alignItems: 'center' },
  secondaryText: { fontWeight: '600', fontSize: 15 },
});
