/**
 * Group gifts in the item sheet (#73, behind `group-gifts`): "Go in on it
 * together" to start one, and once started a card with the bar, who's in,
 * Chip in, the group's chat, and the organiser's Mark bought / Change price /
 * Call it off. After it's bought, the organiser ticks people off as they
 * settle up. The list's owner never sees any of this.
 */
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator, Alert, Modal, Pressable, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { KeyboardSafeView } from '../common/KeyboardSafeView';
import { useAppTheme } from '../../theme/ThemeContext';
import {
  formatAmount, GroupGift, GroupGiftService, Pledge, pledgedShare, stillNeeded,
} from '../../services/GroupGiftService';
import { parsePriceInput } from '../../utils/price';
import { posthog } from '../../config/posthog';
import { CrashLogger } from '../../services/LoggingService';

/** Reads a money field: a positive amount, null when empty, or an error. */
function readAmount(text: string, required: boolean): { value: number | null; error?: string } {
  const parsed = parsePriceInput(text);
  if (!parsed.ok) return { value: null, error: parsed.message };
  if (parsed.value === null || parsed.value <= 0) {
    return required ? { value: null, error: 'Enter an amount above zero.' } : { value: null };
  }
  return { value: parsed.value };
}

// ---------------------------------------------------------------------------
// Starting one

interface GoInTogetherProps {
  itemId: string;
  itemName: string;
  /** The item's price, to start the target from. */
  price: number | null;
  /** The owner's first name, for "Sam won't see". */
  ownerName?: string | null;
  onStarted: () => void;
}

/** The "Go in on it together" row, and its sheet. */
export function GoInTogether({ itemId, itemName, price, ownerName, onStarted }: GoInTogetherProps) {
  const { colors } = useAppTheme();
  const [open, setOpen] = useState(false);
  return (
    <>
      <TouchableOpacity
        style={[styles.row, { borderColor: colors.border }]}
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        testID="group-gift-start"
      >
        <FontAwesome5 name="hand-holding-heart" size={15} color={colors.primary} style={styles.rowIcon} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.rowTitle, { color: colors.text }]}>Go in on it together</Text>
          <Text style={[styles.rowSub, { color: colors.textDim }]}>
            Split it with others on the list. {ownerName || 'The list’s owner'} won’t see.
          </Text>
        </View>
        <FontAwesome5 name="chevron-right" size={12} color={colors.textDim} />
      </TouchableOpacity>
      <StartGroupGiftSheet
        visible={open}
        itemId={itemId}
        itemName={itemName}
        price={price}
        onClose={() => setOpen(false)}
        onStarted={onStarted}
      />
    </>
  );
}

interface StartSheetProps {
  visible: boolean;
  itemId: string;
  itemName: string;
  price: number | null;
  onClose: () => void;
  onStarted: () => void;
}

export function StartGroupGiftSheet({ visible, itemId, itemName, price, onClose, onStarted }: StartSheetProps) {
  const { colors } = useAppTheme();
  const [target, setTarget] = useState('');
  const [mine, setMine] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setTarget(price ? price.toFixed(2) : '');
    setMine('');
    setError(null);
  }, [visible]);

  const start = async () => {
    const t = readAmount(target, true);
    if (t.error) return setError(t.error);
    const m = readAmount(mine, false);
    if (m.error) return setError(m.error);
    setBusy(true);
    try {
      await GroupGiftService.start(itemId, t.value!, m.value);
      posthog?.capture('group_gift_started', { with_pledge: m.value !== null });
      onStarted();
      onClose();
    } catch (e: any) {
      setError(e?.message || 'Couldn’t start it. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose} testID="group-gift-start-sheet">
      <Text style={[styles.title, { color: colors.text }]}>Go in on it together</Text>
      <Text style={[styles.sub, { color: colors.textDim }]} numberOfLines={1}>{itemName}</Text>
      <Text style={[styles.label, { color: colors.text }]}>What does it cost?</Text>
      <MoneyInput value={target} onChange={(t) => { setTarget(t); setError(null); }} testID="group-gift-target" label="What it costs" />
      <Text style={[styles.label, { color: colors.text, marginTop: 14 }]}>Your share (optional)</Text>
      <MoneyInput value={mine} onChange={(t) => { setMine(t); setError(null); }} testID="group-gift-mine" label="Your share" />
      <Text style={[styles.hint, { color: colors.textDim }]}>
        This reserves it for the group, and tells everyone else giving from the list so they can chip in. No money goes through GiftList.
      </Text>
      {error && <Text style={[styles.error, { color: colors.dangerText }]}>{error}</Text>}
      <PrimaryButton label="Start group gift" busy={busy} onPress={start} testID="group-gift-start-save" />
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// The card once started

interface CardProps {
  gift: GroupGift;
  currentUserId: string;
  /** Reloads the list's group gifts after a change. */
  onChanged: () => void;
  /** Opens the group gift's chat. */
  onOpenChat?: (conversationId: string) => void;
}

export function GroupGiftCard({ gift, currentUserId, onChanged, onOpenChat }: CardProps) {
  const { colors } = useAppTheme();
  const isOrganiser = gift.organiserId === currentUserId;
  const chippedIn = gift.myAmount !== null;
  const open = gift.status === 'open';
  const [pledges, setPledges] = useState<Pledge[] | null>(null);
  const [sheet, setSheet] = useState<'chip' | 'price' | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isOrganiser && !chippedIn) {
      setPledges(null);
      return;
    }
    let live = true;
    GroupGiftService.pledges(gift.id)
      .then((p) => { if (live) setPledges(p); })
      .catch(() => { if (live) setPledges(null); });
    return () => { live = false; };
  }, [gift.id, gift.pledged, gift.status, isOrganiser, chippedIn]);

  const act = async (what: string, run: () => Promise<void>) => {
    setBusy(true);
    try {
      await run();
      posthog?.capture(what);
      onChanged();
    } catch (e: any) {
      CrashLogger.error(e, `GroupGiftCard.${what}`);
      Alert.alert('Couldn’t do that', e?.message || 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const markBought = () => Alert.alert(
    'Mark it bought?',
    'Everyone who chipped in is told what they owe you.',
    [{ text: 'Cancel', style: 'cancel' }, { text: 'Mark bought', onPress: () => act('group_gift_bought', () => GroupGiftService.markBought(gift.id)) }]
  );
  const callOff = () => Alert.alert(
    'Call off the group gift?',
    'The item is freed for anyone to get, and everyone who chipped in is told.',
    [{ text: 'Keep it', style: 'cancel' }, { text: 'Call it off', style: 'destructive', onPress: () => act('group_gift_cancelled', () => GroupGiftService.cancel(gift.id)) }]
  );
  const togglePaid = (p: Pledge) =>
    act('group_gift_paid_toggled', async () => {
      await GroupGiftService.setPaid(gift.id, p.userId, !p.paidAt);
      setPledges((all) => all?.map((x) => (x.userId === p.userId ? { ...x, paidAt: x.paidAt ? null : new Date().toISOString() } : x)) ?? null);
    });

  const needed = stillNeeded(gift);
  const people = gift.pledgeCount === 1 ? '1 person' : `${gift.pledgeCount} people`;

  return (
    <View style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]} testID="group-gift-card">
      <View style={styles.cardHead}>
        <FontAwesome5 name="hand-holding-heart" size={14} color={colors.primary} />
        <Text style={[styles.cardTitle, { color: colors.text }]}>{open ? 'Group gift' : 'Group gift · bought'}</Text>
      </View>
      <Text style={[styles.sub, { color: colors.textDim, marginBottom: 10 }]}>
        {isOrganiser ? 'You’re organising this' : `Organised by ${gift.organiserName}`}
      </Text>

      <View style={[styles.bar, { backgroundColor: colors.surfaceMuted }]}>
        <View style={[styles.barFill, { backgroundColor: open ? colors.primary : colors.successText, width: `${Math.round(pledgedShare(gift) * 100)}%` }]} />
      </View>
      <Text style={[styles.amounts, { color: colors.text }]} testID="group-gift-amounts">
        {formatAmount(gift.pledged)} of {formatAmount(gift.target)}
        <Text style={{ color: colors.textDim, fontWeight: '400' }}>
          {' · '}{people}{open && needed > 0 ? ` · ${formatAmount(needed)} to go` : ''}
        </Text>
      </Text>

      {pledges && pledges.length > 0 && (
        <View style={styles.pledges}>
          {pledges.map((p) => (
            <View key={p.userId} style={styles.pledgeRow}>
              <Text style={[styles.pledgeName, { color: colors.text }]} numberOfLines={1}>
                {p.userId === currentUserId ? 'You' : p.name}
              </Text>
              <Text style={[styles.pledgeAmount, { color: colors.text }]}>{formatAmount(p.amount)}</Text>
              {!open && isOrganiser && p.userId !== currentUserId ? (
                <TouchableOpacity onPress={() => togglePaid(p)} disabled={busy} style={styles.paid} accessibilityRole="button" testID={`group-gift-paid-${p.userId}`}>
                  <FontAwesome5 name={p.paidAt ? 'check-circle' : 'circle'} solid={!!p.paidAt} size={14} color={p.paidAt ? colors.successText : colors.textDim} />
                  <Text style={{ color: p.paidAt ? colors.successText : colors.textDim, fontSize: 12, marginLeft: 4 }}>{p.paidAt ? 'Paid' : 'Not paid'}</Text>
                </TouchableOpacity>
              ) : !open && p.paidAt ? (
                <Text style={[styles.paidText, { color: colors.successText }]}>Paid</Text>
              ) : null}
            </View>
          ))}
        </View>
      )}

      {!open && !isOrganiser && chippedIn && (
        <Text style={[styles.hint, { color: colors.text }]} testID="group-gift-settle">
          {gift.myPaidAt
            ? `${gift.organiserName} has your ${formatAmount(gift.myAmount!)}. All settled.`
            : `You pledged ${formatAmount(gift.myAmount!)}, so settle up with ${gift.organiserName}.`}
        </Text>
      )}

      {open && (
        <TouchableOpacity
          style={[styles.primary, { backgroundColor: chippedIn ? colors.surfaceMuted : colors.primary }]}
          onPress={() => setSheet('chip')}
          disabled={busy}
          accessibilityRole="button"
          testID="group-gift-chip-in"
        >
          <Text style={[styles.primaryText, { color: chippedIn ? colors.text : colors.onPrimary }]}>
            {chippedIn ? `Your share: ${formatAmount(gift.myAmount!)} · Change` : 'Chip in'}
          </Text>
        </TouchableOpacity>
      )}

      {gift.conversationId && onOpenChat && (
        <TouchableOpacity style={styles.link} onPress={() => onOpenChat(gift.conversationId!)} accessibilityRole="button" testID="group-gift-chat">
          <FontAwesome5 name="comments" size={13} color={colors.primary} />
          <Text style={[styles.linkText, { color: colors.primary }]}>Open the group’s chat</Text>
        </TouchableOpacity>
      )}

      {open && isOrganiser && (
        <View style={styles.organiser}>
          <TouchableOpacity onPress={markBought} disabled={busy} accessibilityRole="button" testID="group-gift-mark-bought">
            <Text style={[styles.linkText, { color: colors.primary }]}>I bought it</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setSheet('price')} disabled={busy} accessibilityRole="button" testID="group-gift-change-price">
            <Text style={[styles.linkText, { color: colors.primary }]}>Change price</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={callOff} disabled={busy} accessibilityRole="button" testID="group-gift-call-off">
            <Text style={[styles.linkText, { color: colors.dangerText }]}>Call it off</Text>
          </TouchableOpacity>
        </View>
      )}

      <AmountSheet
        visible={sheet === 'chip'}
        title={chippedIn ? 'Change your share' : 'Chip in'}
        sub={needed > 0 ? `${formatAmount(needed)} still needed` : 'It’s covered. You can still chip in.'}
        initial={gift.myAmount ?? null}
        quick={[20, 50, ...(needed > 0 && needed !== 20 && needed !== 50 ? [needed + (gift.myAmount ?? 0)] : [])]}
        confirmLabel={(v) => (v ? `Chip in ${formatAmount(v)}` : 'Chip in')}
        onConfirm={async (v) => {
          await GroupGiftService.pledge(gift.id, v);
          posthog?.capture(chippedIn ? 'group_gift_pledge_changed' : 'group_gift_pledged');
          onChanged();
        }}
        removeLabel={chippedIn ? 'Take back my share' : undefined}
        onRemove={chippedIn ? async () => {
          await GroupGiftService.pledge(gift.id, null);
          posthog?.capture('group_gift_pledge_removed');
          onChanged();
        } : undefined}
        onClose={() => setSheet(null)}
      />
      <AmountSheet
        visible={sheet === 'price'}
        title="What does it cost?"
        sub="The bar fills towards this."
        initial={gift.target}
        quick={[]}
        confirmLabel={() => 'Save'}
        onConfirm={async (v) => {
          await GroupGiftService.setTarget(gift.id, v);
          posthog?.capture('group_gift_target_changed');
          onChanged();
        }}
        onClose={() => setSheet(null)}
      />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Small parts

interface AmountSheetProps {
  visible: boolean;
  title: string;
  sub: string;
  initial: number | null;
  /** Quick amounts to tap. */
  quick: number[];
  confirmLabel: (value: number | null) => string;
  onConfirm: (value: number) => Promise<void>;
  removeLabel?: string;
  onRemove?: () => Promise<void>;
  onClose: () => void;
}

/** A sheet to pick an amount. */
export function AmountSheet({ visible, title, sub, initial, quick, confirmLabel, onConfirm, removeLabel, onRemove, onClose }: AmountSheetProps) {
  const { colors } = useAppTheme();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setText(initial ? initial.toFixed(2) : '');
    setError(null);
  }, [visible]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
      onClose();
    } catch (e: any) {
      setError(e?.message || 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const current = readAmount(text, false).value;
  return (
    <Sheet visible={visible} onClose={onClose} testID="amount-sheet">
      <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
      <Text style={[styles.sub, { color: colors.textDim, marginBottom: 14 }]}>{sub}</Text>
      <MoneyInput value={text} onChange={(t) => { setText(t); setError(null); }} testID="amount-input" label={title} />
      {quick.length > 0 && (
        <View style={styles.chips}>
          {quick.map((q) => {
            const value = q.toFixed(2);
            const selected = text === value;
            return (
              <TouchableOpacity
                key={q}
                onPress={() => setText(value)}
                style={[styles.chip, { borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.primary : colors.card }]}
                accessibilityRole="button"
                testID={`amount-quick-${q}`}
              >
                <Text style={{ color: selected ? colors.onPrimary : colors.text, fontWeight: '600', fontSize: 13 }}>{formatAmount(q)}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}
      {error && <Text style={[styles.error, { color: colors.dangerText }]}>{error}</Text>}
      <PrimaryButton
        label={confirmLabel(current)}
        busy={busy}
        testID="amount-confirm"
        onPress={() => {
          const v = readAmount(text, true);
          if (v.error) return setError(v.error);
          run(() => onConfirm(v.value!));
        }}
      />
      {removeLabel && onRemove && (
        <TouchableOpacity style={styles.secondary} onPress={() => run(onRemove)} disabled={busy} accessibilityRole="button" testID="amount-remove">
          <Text style={[styles.secondaryText, { color: colors.dangerText }]}>{removeLabel}</Text>
        </TouchableOpacity>
      )}
    </Sheet>
  );
}

function Sheet({ visible, onClose, testID, children }: { visible: boolean; onClose: () => void; testID: string; children: React.ReactNode }) {
  const { colors } = useAppTheme();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardSafeView style={{ flex: 1 }}>
        <Pressable style={[styles.backdrop, { backgroundColor: colors.overlay }]} onPress={onClose} />
        <View style={[styles.sheet, { backgroundColor: colors.card }]} testID={testID}>{children}</View>
      </KeyboardSafeView>
    </Modal>
  );
}

function MoneyInput({ value, onChange, testID, label }: { value: string; onChange: (t: string) => void; testID: string; label: string }) {
  const { colors } = useAppTheme();
  return (
    <View style={[styles.inputWrap, { backgroundColor: colors.surfaceMuted }]}>
      <Text style={[styles.currency, { color: colors.textDim }]}>$</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        keyboardType="decimal-pad"
        style={[styles.input, { color: colors.text }]}
        placeholder="0.00"
        placeholderTextColor={colors.placeholder}
        accessibilityLabel={label}
        testID={testID}
      />
    </View>
  );
}

function PrimaryButton({ label, busy, onPress, testID }: { label: string; busy: boolean; onPress: () => void; testID: string }) {
  const { colors } = useAppTheme();
  return (
    <TouchableOpacity
      style={[styles.primary, { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1, marginTop: 16 }]}
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      testID={testID}
    >
      {busy ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={[styles.primaryText, { color: colors.onPrimary }]}>{label}</Text>}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  row: { width: '100%', flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, padding: 12, marginTop: 10 },
  rowIcon: { marginRight: 12, width: 18, textAlign: 'center' },
  rowTitle: { fontSize: 15, fontWeight: '600' },
  rowSub: { fontSize: 12, marginTop: 2 },
  card: { width: '100%', borderWidth: 1, borderRadius: 12, padding: 14, marginTop: 10 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { fontSize: 16, fontWeight: '700' },
  bar: { height: 8, borderRadius: 4, overflow: 'hidden' },
  barFill: { height: 8, borderRadius: 4 },
  amounts: { fontSize: 14, fontWeight: '700', marginTop: 6 },
  pledges: { marginTop: 10, gap: 6 },
  pledgeRow: { flexDirection: 'row', alignItems: 'center' },
  pledgeName: { flex: 1, fontSize: 14 },
  pledgeAmount: { fontSize: 14, fontWeight: '600', marginLeft: 8 },
  paid: { flexDirection: 'row', alignItems: 'center', marginLeft: 12 },
  paidText: { fontSize: 12, marginLeft: 12, fontWeight: '600' },
  organiser: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 12 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  linkText: { fontSize: 14, fontWeight: '700' },
  backdrop: { flex: 1 },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 32 },
  title: { fontSize: 18, fontWeight: '700' },
  sub: { fontSize: 13, marginTop: 2 },
  label: { fontSize: 14, fontWeight: '600', marginTop: 14, marginBottom: 8 },
  inputWrap: { flexDirection: 'row', alignItems: 'center', borderRadius: 10, paddingHorizontal: 12 },
  currency: { fontSize: 18, marginRight: 4 },
  input: { flex: 1, fontSize: 18, paddingVertical: 10 },
  chips: { flexDirection: 'row', gap: 8, marginTop: 10 },
  chip: { borderWidth: 1, borderRadius: 16, paddingVertical: 6, paddingHorizontal: 12 },
  hint: { fontSize: 12, marginTop: 10 },
  error: { fontSize: 13, marginTop: 8 },
  primary: { borderRadius: 10, paddingVertical: 13, alignItems: 'center', marginTop: 12 },
  primaryText: { fontWeight: '700', fontSize: 15 },
  secondary: { paddingVertical: 12, alignItems: 'center' },
  secondaryText: { fontWeight: '600', fontSize: 15 },
});
