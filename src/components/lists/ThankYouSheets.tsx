/**
 * The two small sheets of the thank-you tracker (#18): writing a thank-you
 * to the person who gave a gift, and adding a gift that wasn't on the list.
 * Both keep their text fields above the keyboard.
 */
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator, Modal, Pressable, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { KeyboardSafeView } from '../common/KeyboardSafeView';
import { useAppTheme } from '../../theme/ThemeContext';
import { fillPhrase, MAX_THANK_YOU_LENGTH, THANK_YOU_PHRASES } from '../../services/ThankYouService';

interface ThankYouSheetProps {
  visible: boolean;
  itemName: string;
  giverName: string;
  /** Sends the message; resolves once it's sent. */
  onSend: (message: string) => Promise<void>;
  /** Ticks it without sending anything. */
  onJustMark: () => Promise<void>;
  onClose: () => void;
}

/** "Say thank you to Jo": quick phrases, a message, Send, or just mark it. */
export function ThankYouSheet({ visible, itemName, giverName, onSend, onJustMark, onClose }: ThankYouSheetProps) {
  const { colors } = useAppTheme();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setText('');
    setError(null);
  }, [visible]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      onClose();
    } catch (e: any) {
      setError(e?.message || 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const send = () => {
    if (!text.trim()) {
      setError('Write a message, or just mark it as thanked.');
      return;
    }
    run(() => onSend(text.trim()));
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardSafeView style={{ flex: 1 }}>
        <Pressable style={[styles.backdrop, { backgroundColor: colors.overlay }]} onPress={onClose} />
        <View style={[styles.sheet, { backgroundColor: colors.card }]} testID="thank-you-sheet">
          <Text style={[styles.title, { color: colors.text }]}>Say thank you to {giverName}</Text>
          <Text style={[styles.sub, { color: colors.textDim }]} numberOfLines={1}>For the {itemName}</Text>

          <View style={styles.chips}>
            {THANK_YOU_PHRASES.map((phrase, i) => (
              <TouchableOpacity
                key={phrase}
                onPress={() => setText(fillPhrase(phrase, itemName))}
                style={[styles.chip, { borderColor: colors.border }]}
                accessibilityRole="button"
                testID={`thank-you-phrase-${i}`}
              >
                <Text style={{ color: colors.text, fontSize: 13 }} numberOfLines={1}>{fillPhrase(phrase, itemName)}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <TextInput
            value={text}
            onChangeText={(t) => {
              setText(t);
              setError(null);
            }}
            multiline
            maxLength={MAX_THANK_YOU_LENGTH}
            placeholder="Write your thank-you"
            placeholderTextColor={colors.placeholder}
            style={[styles.input, { color: colors.text, backgroundColor: colors.surfaceMuted }]}
            accessibilityLabel="Your thank-you message"
            testID="thank-you-input"
          />
          <Text style={[styles.hint, { color: colors.textDim }]}>
            Friends get it in your chat. Anyone else gets it as a notification.
          </Text>
          {error && <Text style={[styles.error, { color: colors.dangerText }]}>{error}</Text>}

          <TouchableOpacity
            style={[styles.primary, { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1 }]}
            onPress={send}
            disabled={busy}
            accessibilityRole="button"
            testID="thank-you-send"
          >
            {busy ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={[styles.primaryText, { color: colors.onPrimary }]}>Send thank-you</Text>}
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondary}
            onPress={() => run(onJustMark)}
            disabled={busy}
            accessibilityRole="button"
            testID="thank-you-just-mark"
          >
            <Text style={[styles.secondaryText, { color: colors.primary }]}>Just mark as thanked</Text>
          </TouchableOpacity>
        </View>
      </KeyboardSafeView>
    </Modal>
  );
}

interface AddGiftSheetProps {
  visible: boolean;
  onAdd: (description: string, giverName: string) => Promise<void>;
  onClose: () => void;
}

/** "Add a gift that wasn't on the list": what it was and who it was from. */
export function AddGiftSheet({ visible, onAdd, onClose }: AddGiftSheetProps) {
  const { colors } = useAppTheme();
  const [what, setWhat] = useState('');
  const [from, setFrom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setWhat('');
    setFrom('');
    setError(null);
  }, [visible]);

  const add = async () => {
    if (!what.trim() || !from.trim()) {
      setError('Add what it was and who it was from.');
      return;
    }
    setBusy(true);
    try {
      await onAdd(what.trim(), from.trim());
      onClose();
    } catch (e: any) {
      setError(e?.message || 'Could not add it. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const field = [styles.field, { color: colors.text, backgroundColor: colors.surfaceMuted }];
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardSafeView style={{ flex: 1 }}>
        <Pressable style={[styles.backdrop, { backgroundColor: colors.overlay }]} onPress={onClose} />
        <View style={[styles.sheet, { backgroundColor: colors.card }]} testID="add-gift-sheet">
          <Text style={[styles.title, { color: colors.text }]}>A gift that wasn’t on the list</Text>
          <Text style={[styles.sub, { color: colors.textDim }]}>So you can keep track of thanking them too. Only you see this.</Text>
          <TextInput
            value={what}
            onChangeText={setWhat}
            maxLength={120}
            placeholder="What was it? e.g. Wool socks"
            placeholderTextColor={colors.placeholder}
            style={field}
            testID="add-gift-what"
          />
          <TextInput
            value={from}
            onChangeText={setFrom}
            maxLength={80}
            placeholder="Who was it from? e.g. Gran"
            placeholderTextColor={colors.placeholder}
            style={field}
            testID="add-gift-from"
          />
          {error && <Text style={[styles.error, { color: colors.dangerText }]}>{error}</Text>}
          <TouchableOpacity
            style={[styles.primary, { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1, marginTop: 12 }]}
            onPress={add}
            disabled={busy}
            accessibilityRole="button"
            testID="add-gift-save"
          >
            {busy ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={[styles.primaryText, { color: colors.onPrimary }]}>Add gift</Text>}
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
  sub: { fontSize: 13, marginTop: 2, marginBottom: 14 },
  chips: { gap: 8, marginBottom: 12 },
  chip: { borderWidth: 1, borderRadius: 16, paddingVertical: 7, paddingHorizontal: 12, alignSelf: 'flex-start', maxWidth: '100%' },
  input: { borderRadius: 10, padding: 12, minHeight: 90, fontSize: 15, textAlignVertical: 'top' },
  field: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, fontSize: 15, marginBottom: 10 },
  hint: { fontSize: 12, marginTop: 8 },
  error: { fontSize: 13, marginTop: 8 },
  primary: { borderRadius: 10, paddingVertical: 14, alignItems: 'center', marginTop: 16 },
  primaryText: { fontWeight: '700', fontSize: 16 },
  secondary: { paddingVertical: 12, alignItems: 'center' },
  secondaryText: { fontWeight: '600', fontSize: 15 },
});
