/**
 * One gift exchange, or Secret Santa (#66, behind `secret-santa`).
 *
 * Before the draw: the code to invite people, who's in, your note for
 * whoever draws you, and for the organiser the pairs kept apart and "Draw
 * names". After the draw: who you're getting a gift for (tap to reveal) and
 * their note. Always: the exchange's group chat.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, Alert, Modal, Pressable, Share, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { FontAwesome5 } from '@expo/vector-icons';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { AppStackParamList } from '../navigation/AppNavigator';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import { useAuth } from '../hooks/useAuth';
import { KeyboardSafeScrollView } from '../components/common/KeyboardSafeView';
import { ExchangeForm } from '../components/exchanges/ExchangeForm';
import {
  budgetLabel, ExchangeDetails, ExchangeService, MAX_WISH_LENGTH, MIN_TO_DRAW, exchangeSubtitle,
} from '../services/ExchangeService';
import { CrashLogger } from '../services/LoggingService';
import { posthog } from '../config/posthog';
import { goToConversation } from '../navigation/goToConversation';

/** The invite message for the share sheet. */
export const exchangeInvite = (x: Pick<ExchangeDetails, 'name' | 'code'>) =>
  `Join my gift exchange “${x.name}” on GiftList: tap Join on My Lists and enter ${x.code}.`;

export function ExchangeScreen() {
  const route = useRoute<RouteProp<AppStackParamList, 'Exchange'>>();
  const navigation = useNavigation<any>();
  const { exchangeId } = route.params;
  const { user } = useAuth();
  const me = user?.uid ?? '';
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [x, setX] = useState<ExchangeDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [gone, setGone] = useState(false);
  const [wish, setWish] = useState('');
  const [wishSaved, setWishSaved] = useState(true);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [pairing, setPairing] = useState(false);

  const load = useCallback(async () => {
    try {
      const details = await ExchangeService.details(exchangeId);
      setX(details);
      setWish(details.myWish ?? '');
      setWishSaved(true);
      navigation.setOptions?.({ title: details.name });
    } catch (e: any) {
      if (/not found/i.test(e?.message ?? '')) setGone(true);
      else CrashLogger.error(e, 'ExchangeScreen.load');
    } finally {
      setLoading(false);
    }
  }, [exchangeId, navigation]);

  useEffect(() => { load(); }, [load]);

  const run = async (what: string, action: () => Promise<void>, after?: () => void) => {
    setBusy(true);
    try {
      await action();
      posthog?.capture(what);
      if (after) after();
      else await load();
    } catch (e: any) {
      Alert.alert('Couldn’t do that', e?.message || 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>;
  }
  if (gone || !x) {
    return (
      <View style={styles.center} testID="exchange-gone">
        <Text style={styles.dim}>{gone ? 'You’re no longer in this exchange.' : 'Couldn’t load it. Please try again.'}</Text>
      </View>
    );
  }

  const isOrganiser = x.organiserId === me;
  const open = x.status === 'open';
  const nameOf = (id: string) => (id === me ? 'You' : x.members.find((m) => m.userId === id)?.name ?? 'Someone');

  const draw = () => Alert.alert(
    'Draw names now?',
    'Nobody can join or leave after this. Everyone will be told to check who they got.',
    [{ text: 'Not yet', style: 'cancel' }, { text: 'Draw names', onPress: () => run('exchange_drawn', () => ExchangeService.draw(x.id)) }]
  );
  const leave = () => Alert.alert('Leave this exchange?', 'You’ll also leave its chat.', [
    { text: 'Stay', style: 'cancel' },
    { text: 'Leave', style: 'destructive', onPress: () => run('exchange_left', () => ExchangeService.leave(x.id), () => navigation.goBack()) },
  ]);
  const remove = () => Alert.alert('Delete this exchange?', 'Its draw and its chat are deleted for everyone.', [
    { text: 'Keep it', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => run('exchange_deleted', () => ExchangeService.remove(x.id), () => navigation.goBack()) },
  ]);
  const removeMember = (userId: string, name: string) => Alert.alert(`Remove ${name}?`, undefined, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: () => run('exchange_member_removed', () => ExchangeService.removeMember(x.id, userId)) },
  ]);
  const openChat = () => x.conversationId &&
    goToConversation(navigation, x.conversationId);

  return (
    <KeyboardSafeScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content} testID="exchange-screen">
      <View style={styles.card}>
        <Text style={styles.title}>{x.name}</Text>
        <Text style={styles.dim}>{exchangeSubtitle({ ...x, memberCount: x.members.length })}</Text>
        <Text style={[styles.dim, { marginTop: 2 }]}>{isOrganiser ? 'You’re organising this' : `Organised by ${x.organiserName}`}</Text>
      </View>

      {x.match ? (
        <TouchableOpacity
          style={[styles.card, styles.reveal, { backgroundColor: colors.primary }]}
          onPress={() => { setRevealed(true); posthog?.capture('exchange_match_revealed'); }}
          activeOpacity={revealed ? 1 : 0.8}
          accessibilityRole="button"
          testID="exchange-reveal"
        >
          <FontAwesome5 name="gift" size={22} color={colors.onPrimary} />
          <Text style={[styles.revealLabel, { color: colors.onPrimary }]}>You’re getting a gift for…</Text>
          {revealed ? (
            <>
              <Text style={[styles.revealName, { color: colors.onPrimary }]} testID="exchange-match-name">{x.match.name}</Text>
              <Text style={[styles.revealNote, { color: colors.onPrimary }]}>
                {x.match.wish ? `Their note: ${x.match.wish}` : 'They haven’t left a note yet.'}
              </Text>
              {x.budget ? <Text style={[styles.revealNote, { color: colors.onPrimary }]}>Budget: {budgetLabel(x.budget)}</Text> : null}
            </>
          ) : (
            <Text style={[styles.revealHint, { color: colors.onPrimary }]}>Tap to reveal. Keep it secret!</Text>
          )}
        </TouchableOpacity>
      ) : open ? (
        <View style={styles.card} testID="exchange-invite">
          <Text style={styles.section}>Invite people</Text>
          <Text style={styles.code} selectable>{x.code}</Text>
          <Text style={styles.dim}>They tap Join on My Lists and enter this code.</Text>
          <View style={styles.inviteRow}>
            <TouchableOpacity
              style={[styles.smallButton, { backgroundColor: colors.primary }]}
              onPress={() => { Share.share({ message: exchangeInvite(x) }); posthog?.capture('exchange_invite_shared'); }}
              accessibilityRole="button"
              testID="exchange-share"
            >
              <FontAwesome5 name="share-alt" size={13} color={colors.onPrimary} />
              <Text style={[styles.smallButtonText, { color: colors.onPrimary }]}>Share invite</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.smallButton, { backgroundColor: colors.surfaceMuted }]}
              onPress={() => { Clipboard.setStringAsync(x.code); Alert.alert('Copied!', 'The code is copied.'); }}
              accessibilityRole="button"
            >
              <FontAwesome5 name="copy" size={13} color={colors.text} />
              <Text style={[styles.smallButtonText, { color: colors.text }]}>Copy code</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.section}>Your note for your Secret Santa</Text>
        <TextInput
          value={wish}
          onChangeText={(t) => { setWish(t); setWishSaved(false); }}
          multiline
          maxLength={MAX_WISH_LENGTH}
          placeholder="Likes coffee and books. Size M. No candles!"
          placeholderTextColor={colors.placeholder}
          style={styles.wish}
          testID="exchange-wish"
        />
        <View style={styles.wishRow}>
          <Text style={styles.dim}>Only whoever draws you sees this.</Text>
          {!wishSaved && (
            <TouchableOpacity
              onPress={() => run('exchange_wish_saved', async () => { await ExchangeService.setWish(x.id, wish); setWishSaved(true); }, () => {})}
              disabled={busy}
              accessibilityRole="button"
              testID="exchange-wish-save"
            >
              <Text style={styles.link}>Save</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {x.conversationId && (
        <TouchableOpacity style={[styles.card, styles.rowCard]} onPress={openChat} accessibilityRole="button" testID="exchange-chat">
          <FontAwesome5 name="comments" size={16} color={colors.primary} />
          <Text style={[styles.rowText, { color: colors.primary }]}>Open the group chat</Text>
          <FontAwesome5 name="chevron-right" size={12} color={colors.textDim} />
        </TouchableOpacity>
      )}

      <Text style={styles.heading}>{x.members.length === 1 ? '1 person' : `${x.members.length} people`}</Text>
      <View style={styles.card}>
        {x.members.map((m) => (
          <View key={m.userId} style={styles.member}>
            <Text style={styles.memberName}>
              {m.userId === me ? 'You' : m.name}{m.userId === x.organiserId ? ' · organiser' : ''}
            </Text>
            {m.hasWish && <FontAwesome5 name="sticky-note" size={12} color={colors.textDim} />}
            {isOrganiser && open && m.userId !== me && (
              <TouchableOpacity onPress={() => removeMember(m.userId, m.name)} hitSlop={8} style={{ marginLeft: 12 }} accessibilityRole="button" testID={`exchange-remove-${m.userId}`}>
                <Text style={[styles.link, { color: colors.dangerText }]}>Remove</Text>
              </TouchableOpacity>
            )}
          </View>
        ))}
      </View>

      {isOrganiser && open && (
        <>
          <Text style={styles.heading}>Keep pairs apart</Text>
          <View style={styles.card}>
            <Text style={styles.dim}>For couples or anyone who shouldn’t draw each other. Only you see this.</Text>
            {x.exclusions.map(([a, b]) => (
              <View key={`${a}-${b}`} style={styles.member}>
                <Text style={styles.memberName}>{nameOf(a)} & {nameOf(b)}</Text>
                <TouchableOpacity
                  onPress={() => run('exchange_pair_removed', () => ExchangeService.setExclusion(x.id, a, b, false))}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Let them draw each other"
                >
                  <FontAwesome5 name="times" size={13} color={colors.textDim} />
                </TouchableOpacity>
              </View>
            ))}
            {x.members.length >= 2 && (
              <TouchableOpacity onPress={() => setPairing(true)} style={{ marginTop: 10 }} accessibilityRole="button" testID="exchange-add-pair">
                <Text style={styles.link}>Add a pair</Text>
              </TouchableOpacity>
            )}
          </View>

          <TouchableOpacity
            style={[styles.primary, { backgroundColor: x.members.length >= MIN_TO_DRAW ? colors.primary : colors.border }]}
            onPress={draw}
            disabled={busy || x.members.length < MIN_TO_DRAW}
            accessibilityRole="button"
            testID="exchange-draw"
          >
            <Text style={[styles.primaryText, { color: x.members.length >= MIN_TO_DRAW ? colors.onPrimary : colors.textDim }]}>
              {x.members.length >= MIN_TO_DRAW ? 'Draw names' : `Draw names (needs ${MIN_TO_DRAW} people)`}
            </Text>
          </TouchableOpacity>
        </>
      )}
      {!isOrganiser && open && <Text style={[styles.dim, { textAlign: 'center' }]}>{x.organiserName} will draw names once everyone’s in.</Text>}

      <View style={styles.footer}>
        {isOrganiser ? (
          <>
            <TouchableOpacity onPress={() => setEditing(true)} accessibilityRole="button" testID="exchange-edit">
              <Text style={styles.link}>Change name, budget or day</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={remove} accessibilityRole="button" testID="exchange-delete">
              <Text style={[styles.link, { color: colors.dangerText }]}>Delete exchange</Text>
            </TouchableOpacity>
          </>
        ) : open ? (
          <TouchableOpacity onPress={leave} accessibilityRole="button" testID="exchange-leave">
            <Text style={[styles.link, { color: colors.dangerText }]}>Leave exchange</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <ExchangeForm
        visible={editing}
        initial={{ name: x.name, budget: x.budget, giftDate: x.giftDate }}
        onClose={() => setEditing(false)}
        onSave={async (v) => {
          await ExchangeService.update(x.id, v.name, v.budget, v.giftDate);
          posthog?.capture('exchange_updated');
          await load();
        }}
      />
      <PairPicker
        visible={pairing}
        members={x.members.map((m) => ({ id: m.userId, name: m.userId === me ? 'You' : m.name }))}
        onClose={() => setPairing(false)}
        onPick={(a, b) => run('exchange_pair_added', () => ExchangeService.setExclusion(x.id, a, b, true))}
      />
    </KeyboardSafeScrollView>
  );
}

/** Pick two people to keep apart. */
function PairPicker({ visible, members, onClose, onPick }: {
  visible: boolean;
  members: { id: string; name: string }[];
  onClose: () => void;
  onPick: (a: string, b: string) => void;
}) {
  const { colors } = useAppTheme();
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => { if (visible) setPicked([]); }, [visible]);
  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p.slice(-1), id]));
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: colors.overlay }} onPress={onClose} />
      <View style={{ backgroundColor: colors.card, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 32 }} testID="pair-picker">
        <Text style={{ fontSize: 18, fontWeight: '700', color: colors.text }}>Who shouldn’t draw each other?</Text>
        <Text style={{ fontSize: 13, color: colors.textDim, marginTop: 2, marginBottom: 12 }}>Pick two people.</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {members.map((m) => {
            const on = picked.includes(m.id);
            return (
              <TouchableOpacity
                key={m.id}
                onPress={() => toggle(m.id)}
                style={{ borderWidth: 1, borderRadius: 16, paddingVertical: 7, paddingHorizontal: 14, borderColor: on ? colors.primary : colors.border, backgroundColor: on ? colors.primary : colors.card }}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                testID={`pair-${m.id}`}
              >
                <Text style={{ color: on ? colors.onPrimary : colors.text, fontWeight: '600' }}>{m.name}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <TouchableOpacity
          style={{ borderRadius: 10, paddingVertical: 14, alignItems: 'center', marginTop: 20, backgroundColor: picked.length === 2 ? colors.primary : colors.border }}
          disabled={picked.length !== 2}
          onPress={() => { onPick(picked[0], picked[1]); onClose(); }}
          accessibilityRole="button"
          testID="pair-save"
        >
          <Text style={{ fontWeight: '700', fontSize: 16, color: picked.length === 2 ? colors.onPrimary : colors.textDim }}>Keep them apart</Text>
        </TouchableOpacity>
      </View>
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.background },
  content: { padding: 16, paddingBottom: 40 },
  card: { backgroundColor: colors.card, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: 14, marginBottom: 12 },
  title: { fontSize: 20, fontWeight: '700', color: colors.text },
  dim: { fontSize: 13, color: colors.textDim },
  heading: { fontSize: 13, fontWeight: '700', color: colors.textDim, textTransform: 'uppercase', marginTop: 8, marginBottom: 8 },
  section: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 8 },
  reveal: { alignItems: 'center', paddingVertical: 24, borderWidth: 0 },
  revealLabel: { fontSize: 15, marginTop: 8, fontWeight: '600' },
  revealName: { fontSize: 28, fontWeight: '800', marginTop: 6 },
  revealNote: { fontSize: 14, marginTop: 6, textAlign: 'center' },
  revealHint: { fontSize: 14, marginTop: 8, opacity: 0.9 },
  code: { fontSize: 28, fontWeight: '800', letterSpacing: 4, color: colors.text, marginBottom: 4 },
  inviteRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  smallButton: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 14 },
  smallButtonText: { fontWeight: '700', fontSize: 14 },
  wish: {
    borderRadius: 10, backgroundColor: colors.surfaceMuted, color: colors.text, padding: 12, minHeight: 70,
    fontSize: 15, textAlignVertical: 'top',
  },
  wishRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 },
  rowCard: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowText: { flex: 1, fontSize: 15, fontWeight: '700' },
  member: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
  memberName: { flex: 1, fontSize: 15, color: colors.text },
  link: { fontSize: 14, fontWeight: '700', color: colors.primary },
  primary: { borderRadius: 12, paddingVertical: 15, alignItems: 'center', marginTop: 4, marginBottom: 12 },
  primaryText: { fontSize: 16, fontWeight: '700' },
  footer: { alignItems: 'center', gap: 16, marginTop: 12 },
});
