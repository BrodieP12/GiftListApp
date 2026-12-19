/**
 * The sheet to start a gift exchange (Secret Santa), or change one: its
 * name, a budget per person and the day gifts are swapped. Fields stay above
 * the keyboard.
 */
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator, Modal, Platform, Pressable, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import DateTimePicker from '../common/DatePicker';
import { FontAwesome5 } from '@expo/vector-icons';
import { KeyboardSafeView } from '../common/KeyboardSafeView';
import { useAppTheme } from '../../theme/ThemeContext';
import { MAX_EXCHANGE_NAME } from '../../services/ExchangeService';
import { formatDay, parseDay, toDay } from '../../utils/occasions';
import { parsePriceInput } from '../../utils/price';

export interface ExchangeFormValue {
  name: string;
  budget: number | null;
  giftDate: string | null;
}

interface Props {
  visible: boolean;
  /** The exchange's current values when changing one. */
  initial?: ExchangeFormValue;
  onSave: (value: ExchangeFormValue) => Promise<void>;
  onClose: () => void;
}

export function ExchangeForm({ visible, initial, onSave, onClose }: Props) {
  const { colors } = useAppTheme();
  const [name, setName] = useState('');
  const [budget, setBudget] = useState('');
  const [day, setDay] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setName(initial?.name ?? '');
    setBudget(initial?.budget ? initial.budget.toFixed(2) : '');
    setDay(initial?.giftDate ?? null);
    setPicking(false);
    setError(null);
  }, [visible]);

  const save = async () => {
    if (!name.trim()) return setError('Give it a name, like “Office Secret Santa”.');
    const parsed = parsePriceInput(budget);
    if (!parsed.ok) return setError(parsed.message);
    setBusy(true);
    try {
      await onSave({ name: name.trim(), budget: parsed.value && parsed.value > 0 ? parsed.value : null, giftDate: day });
      onClose();
    } catch (e: any) {
      setError(e?.message || 'Couldn’t save it. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const date = parseDay(day);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardSafeView style={{ flex: 1 }}>
        <Pressable style={[styles.backdrop, { backgroundColor: colors.overlay }]} onPress={onClose} />
        <View style={[styles.sheet, { backgroundColor: colors.card }]} testID="exchange-form">
          <Text style={[styles.title, { color: colors.text }]}>{initial ? 'Change the exchange' : 'Start a gift exchange'}</Text>
          {!initial && (
            <Text style={[styles.sub, { color: colors.textDim }]}>
              Everyone joins with a code, then GiftList draws names. Nobody sees who anyone else got.
            </Text>
          )}

          <Text style={[styles.label, { color: colors.text }]}>Name</Text>
          <TextInput
            value={name}
            onChangeText={(t) => { setName(t); setError(null); }}
            maxLength={MAX_EXCHANGE_NAME}
            placeholder="Office Secret Santa"
            placeholderTextColor={colors.placeholder}
            style={[styles.field, { color: colors.text, backgroundColor: colors.surfaceMuted }]}
            testID="exchange-name"
          />

          <Text style={[styles.label, { color: colors.text }]}>Budget per person (optional)</Text>
          <View style={[styles.money, { backgroundColor: colors.surfaceMuted }]}>
            <Text style={{ color: colors.textDim, fontSize: 16, marginRight: 4 }}>$</Text>
            <TextInput
              value={budget}
              onChangeText={(t) => { setBudget(t); setError(null); }}
              keyboardType="decimal-pad"
              placeholder="25"
              placeholderTextColor={colors.placeholder}
              style={[styles.moneyInput, { color: colors.text }]}
              testID="exchange-budget"
            />
          </View>

          <Text style={[styles.label, { color: colors.text }]}>Gift day (optional)</Text>
          <View style={styles.dateRow}>
            <TouchableOpacity
              style={[styles.field, styles.dateButton, { backgroundColor: colors.surfaceMuted }]}
              onPress={() => setPicking(true)}
              accessibilityRole="button"
              testID="exchange-date"
            >
              <FontAwesome5 name="calendar-alt" size={14} color={colors.textDim} />
              <Text style={{ color: date ? colors.text : colors.textDim, fontSize: 15, marginLeft: 8 }}>
                {date ? formatDay(date) : 'Pick the day'}
              </Text>
            </TouchableOpacity>
            {day && (
              <TouchableOpacity onPress={() => setDay(null)} accessibilityRole="button" accessibilityLabel="No date" hitSlop={10} style={{ marginLeft: 12 }}>
                <FontAwesome5 name="times" size={14} color={colors.textDim} />
              </TouchableOpacity>
            )}
          </View>
          {picking && (
            <DateTimePicker
              value={date ?? new Date()}
              mode="date"
              display={Platform.OS === 'ios' ? 'inline' : 'default'}
              onChange={(event: any, picked?: Date) => {
                if (Platform.OS === 'android') setPicking(false);
                if (event?.type !== 'dismissed' && picked) setDay(toDay(picked));
              }}
            />
          )}
          {/* The iPhone's picker and the web's stay open until Done; Android's closes itself. */}
          {Platform.OS !== 'android' && picking && (
            <TouchableOpacity onPress={() => setPicking(false)} style={{ paddingVertical: 6 }}>
              <Text style={{ color: colors.primary, textAlign: 'center', fontWeight: '600' }}>Done</Text>
            </TouchableOpacity>
          )}

          {error && <Text style={[styles.error, { color: colors.dangerText }]}>{error}</Text>}
          <TouchableOpacity
            style={[styles.primary, { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1 }]}
            onPress={save}
            disabled={busy}
            accessibilityRole="button"
            testID="exchange-save"
          >
            {busy ? <ActivityIndicator color={colors.onPrimary} /> : (
              <Text style={[styles.primaryText, { color: colors.onPrimary }]}>{initial ? 'Save' : 'Start exchange'}</Text>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardSafeView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1 },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 32 },
  title: { fontSize: 18, fontWeight: '700' },
  sub: { fontSize: 13, marginTop: 4 },
  label: { fontSize: 14, fontWeight: '600', marginTop: 16, marginBottom: 6 },
  field: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, fontSize: 15 },
  money: { flexDirection: 'row', alignItems: 'center', borderRadius: 10, paddingHorizontal: 12 },
  moneyInput: { flex: 1, fontSize: 15, paddingVertical: 11 },
  dateRow: { flexDirection: 'row', alignItems: 'center' },
  dateButton: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  error: { fontSize: 13, marginTop: 10 },
  primary: { borderRadius: 10, paddingVertical: 14, alignItems: 'center', marginTop: 20 },
  primaryText: { fontWeight: '700', fontSize: 16 },
});
