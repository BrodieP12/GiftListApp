/**
 * "Who gave what" (#18, behind `thank-yous`): after a list's occasion, its
 * owner sees who gave each gift, ticks off thank-yous and can send one.
 * Gifts that weren't on the list can be added to keep track of those too.
 *
 * It opens the day after; until then the server refuses, so the surprise is
 * kept. People the owner celebrates with on another day have their gifts
 * shown the day after that; until then the screen says who is still to come,
 * not whether they claimed anything. Gifts claimed after the day stay hidden
 * for next time.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, Alert, Image, ScrollView, StyleSheet, Text, TouchableOpacity, View,
} from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { RouteProp, useRoute } from '@react-navigation/native';
import { AppStackParamList } from '../navigation/AppNavigator';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import { useAuth } from '../hooks/useAuth';
import { ListService } from '../services/ListService';
import { UserService } from '../services/UserService';
import { GiftGiver, NOT_YET, OtherGift, ThankYouService } from '../services/ThankYouService';
import { ThankYouSheet, AddGiftSheet } from '../components/lists/ThankYouSheets';
import { celebrationDay, daysUntil, formatDay, parseDay, pastOccasion, sinceLabel, toDay } from '../utils/occasions';
import { GiftList, ListMember } from '../types/models';
import { CrashLogger } from '../services/LoggingService';
import { posthog } from '../config/posthog';

/** "Your birthday was 2 days ago" / "Christmas was yesterday". */
export function thanksHeading(list: Pick<GiftList, 'title' | 'occasionKind'>, on: Date, today = new Date()): string {
  const name = list.occasionKind === 'birthday' ? 'Your birthday' : list.title || 'The day';
  // Celebrated early with someone: the day itself is still to come.
  if (daysUntil(on, today) > 0) return `${name} is ${formatDay(on, true, today)}`;
  const since = sinceLabel(on, today);
  return since === 'today' ? `${name} is today` : `${name} was ${since}`;
}

export function WhoGaveWhatScreen() {
  const route = useRoute<RouteProp<AppStackParamList, 'WhoGaveWhat'>>();
  const { listId } = route.params;
  const { user } = useAuth();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [list, setList] = useState<GiftList | null>(null);
  const [givers, setGivers] = useState<GiftGiver[]>([]);
  const [others, setOthers] = useState<OtherGift[]>([]);
  const [itemCount, setItemCount] = useState(0);
  const [members, setMembers] = useState<ListMember[]>([]);
  // "Jo (Sun, Jan 10)" for everyone the owner is still to celebrate with.
  const [stillToCome, setStillToCome] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [notYet, setNotYet] = useState(false);
  const [failed, setFailed] = useState(false);
  const [thanking, setThanking] = useState<GiftGiver | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const [info, gifts, count, people] = await Promise.all([
        ListService.getList(listId),
        ThankYouService.getGiftGivers(listId),
        ThankYouService.countItems(listId).catch(() => 0),
        ListService.getMembers(listId),
      ]);
      setList(info);
      setGivers(gifts);
      setItemCount(count);
      setMembers(people);
      const on = gifts[0]?.occasionOn ?? (info ? lastDay(info, people) : null);
      setStillToCome(await peopleToCome(on, people));
      setOthers(on ? await ThankYouService.getOtherGifts(listId, on) : []);
      setNotYet(false);
    } catch (e: any) {
      if (e?.message === NOT_YET) setNotYet(true);
      else {
        CrashLogger.error(e, 'WhoGaveWhat.load');
        setFailed(true);
      }
    } finally {
      setLoading(false);
    }
  }, [listId]);

  useEffect(() => {
    load();
  }, [load]);

  const occasionOn = givers[0]?.occasionOn ?? (list ? lastDay(list, members) : null);
  const thankedCount = givers.filter((g) => g.thankedAt).length + others.filter((o) => o.thankedAt).length;
  const total = givers.length + others.length;
  const unclaimed = Math.max(0, itemCount - givers.length);

  const updateGiver = (itemId: string, patch: Partial<GiftGiver>) =>
    setGivers((all) => all.map((g) => (g.itemId === itemId ? { ...g, ...patch } : g)));

  const untick = (gift: GiftGiver) => {
    Alert.alert('Mark as not thanked?', gift.message ? 'The message you sent stays sent.' : undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Mark not thanked',
        onPress: async () => {
          try {
            await ThankYouService.setThanked(listId, gift.itemId, false);
            updateGiver(gift.itemId, { thankedAt: null, message: null });
          } catch (e) {
            CrashLogger.error(e, 'WhoGaveWhat.untick');
            Alert.alert('Couldn’t change that', 'Please try again.');
          }
        },
      },
    ]);
  };

  const toggleOther = async (gift: OtherGift) => {
    const thanked = !gift.thankedAt;
    try {
      await ThankYouService.setOtherThanked(gift.id, thanked);
      setOthers((all) => all.map((o) => (o.id === gift.id ? { ...o, thankedAt: thanked ? new Date().toISOString() : null } : o)));
    } catch (e) {
      CrashLogger.error(e, 'WhoGaveWhat.toggleOther');
      Alert.alert('Couldn’t change that', 'Please try again.');
    }
  };

  const removeOther = (gift: OtherGift) => {
    Alert.alert('Remove this gift?', `${gift.description} from ${gift.giverName}`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            await ThankYouService.removeOtherGift(gift.id);
            setOthers((all) => all.filter((o) => o.id !== gift.id));
          } catch (e) {
            CrashLogger.error(e, 'WhoGaveWhat.removeOther');
          }
        },
      },
    ]);
  };

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (notYet || failed) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]} testID={notYet ? 'thanks-not-yet' : 'thanks-failed'}>
        <FontAwesome5 name={notYet ? 'gift' : 'exclamation-circle'} size={28} color={colors.textDim} />
        <Text style={styles.emptyTitle}>{notYet ? 'Still a surprise' : 'Couldn’t load your gifts'}</Text>
        <Text style={styles.emptySub}>
          {notYet ? 'You’ll see who gave what the day after.' : 'Check your connection and try again.'}
        </Text>
        {failed && (
          <TouchableOpacity onPress={() => { setLoading(true); load(); }} accessibilityRole="button" style={{ marginTop: 14 }}>
            <Text style={styles.link}>Try again</Text>
          </TouchableOpacity>
        )}
      </View>
    );
  }

  const on = parseDay(occasionOn);
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView contentContainerStyle={styles.content} testID="who-gave-what">
        {list && on && <Text style={styles.heading}>{thanksHeading(list, on)}</Text>}
        <Text style={styles.progress} testID="thanks-progress">
          {total === 0 ? 'No gifts to thank yet' : `${thankedCount} of ${total} thanked`}
        </Text>

        {givers.length > 0 && <Text style={styles.section}>From your list</Text>}
        {givers.map((gift) => (
          <View key={gift.itemId} style={styles.row} testID={`thanks-row-${gift.itemId}`}>
            {gift.imageUri ? (
              <Image source={{ uri: gift.imageUri }} style={styles.image} />
            ) : (
              <View style={[styles.image, styles.imageEmpty]}>
                <FontAwesome5 name="gift" size={16} color={colors.textDim} />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text style={styles.name} numberOfLines={1}>{gift.itemName}</Text>
              <Text style={styles.from} numberOfLines={1}>from {gift.giverName}</Text>
            </View>
            {gift.thankedAt ? (
              <TouchableOpacity onPress={() => untick(gift)} style={styles.thanked} accessibilityRole="button" testID={`thanks-done-${gift.itemId}`}>
                <FontAwesome5 name="check" size={11} color={colors.successText} />
                <Text style={[styles.thankedText, { color: colors.successText }]}>Thanked</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity onPress={() => setThanking(gift)} style={styles.thank} accessibilityRole="button" testID={`thanks-thank-${gift.itemId}`}>
                <Text style={styles.thankText}>Thank</Text>
              </TouchableOpacity>
            )}
          </View>
        ))}

        {stillToCome.length > 0 && (
          <Text style={styles.note} testID="thanks-still-to-come">
            You’re still to celebrate with {stillToCome.join(', ')}. Anything from them shows here the day after.
          </Text>
        )}
        {/* Not while someone is still to come: it would call their gift "not given". */}
        {unclaimed > 0 && givers.length > 0 && stillToCome.length === 0 && (
          <Text style={styles.note} testID="thanks-unclaimed">
            {unclaimed === 1 ? '1 item wasn’t given.' : `${unclaimed} items weren’t given.`} They’re still on your list.
          </Text>
        )}

        <Text style={styles.section}>Not on the list</Text>
        {others.map((gift) => (
          <TouchableOpacity
            key={gift.id}
            style={styles.row}
            onLongPress={() => removeOther(gift)}
            activeOpacity={1}
            testID={`thanks-other-${gift.id}`}
          >
            <View style={[styles.image, styles.imageEmpty]}>
              <FontAwesome5 name="gift" size={16} color={colors.textDim} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.name} numberOfLines={1}>{gift.description}</Text>
              <Text style={styles.from} numberOfLines={1}>from {gift.giverName}</Text>
            </View>
            <TouchableOpacity
              onPress={() => toggleOther(gift)}
              style={gift.thankedAt ? styles.thanked : styles.thank}
              accessibilityRole="button"
              testID={`thanks-other-toggle-${gift.id}`}
            >
              {gift.thankedAt && <FontAwesome5 name="check" size={11} color={colors.successText} />}
              <Text style={gift.thankedAt ? [styles.thankedText, { color: colors.successText }] : styles.thankText}>
                {gift.thankedAt ? 'Thanked' : 'Mark thanked'}
              </Text>
            </TouchableOpacity>
          </TouchableOpacity>
        ))}
        <TouchableOpacity style={styles.add} onPress={() => setAdding(true)} accessibilityRole="button" testID="thanks-add-other">
          <FontAwesome5 name="plus" size={12} color={colors.primary} />
          <Text style={styles.link}>Add a gift that wasn’t on the list</Text>
        </TouchableOpacity>
        <Text style={styles.privacy}>Only you can see this page.</Text>
      </ScrollView>

      <ThankYouSheet
        visible={thanking !== null}
        itemName={thanking?.itemName ?? ''}
        giverName={thanking?.giverName ?? ''}
        onClose={() => setThanking(null)}
        onSend={async (message) => {
          if (!thanking) return;
          const chat = await ThankYouService.sendThankYou(listId, thanking.itemId, message);
          updateGiver(thanking.itemId, { thankedAt: new Date().toISOString(), message });
          posthog?.capture('thank_you_sent', { via: chat ? 'chat' : 'notification' });
        }}
        onJustMark={async () => {
          if (!thanking) return;
          await ThankYouService.setThanked(listId, thanking.itemId, true);
          updateGiver(thanking.itemId, { thankedAt: new Date().toISOString() });
          posthog?.capture('thank_you_marked');
        }}
      />
      <AddGiftSheet
        visible={adding}
        onClose={() => setAdding(false)}
        onAdd={async (description, giverName) => {
          if (!user?.uid || !occasionOn) throw new Error('Could not add it. Please try again.');
          const gift = await ThankYouService.addOtherGift(listId, user.uid, occasionOn, description, giverName);
          setOthers((all) => [...all, gift]);
          posthog?.capture('thank_you_other_gift_added');
        }}
      />
    </View>
  );
}

/** The last occasion as "YYYY-MM-DD", for lists with no gifts from the list. */
function lastDay(list: GiftList, members: ListMember[]): string | null {
  const past = pastOccasion(list, undefined, members.map((m) => m.celebrateOn));
  return past && toDay(past.on);
}

/** Who the owner is still to celebrate the occasion on `occasionOn` with, and when. */
async function peopleToCome(occasionOn: string | null, members: ListMember[]): Promise<string[]> {
  const on = parseDay(occasionOn);
  if (!on) return [];
  const days = new Map(members
    .map((m) => [m.userId, celebrationDay(on, m.celebrateOn)] as const)
    .filter(([, day]) => daysUntil(day) >= 0));
  if (days.size === 0) return [];
  const profiles = await UserService.getUserProfiles([...days.keys()]);
  return profiles.map((p) => `${p.givenName || p.displayName || 'someone'} (${formatDay(days.get(p.id)!)})`);
}

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: colors.text, marginTop: 12 },
  emptySub: { fontSize: 14, color: colors.textDim, marginTop: 4, textAlign: 'center' },
  content: { padding: 16, paddingBottom: 40 },
  heading: { fontSize: 20, fontWeight: '700', color: colors.text },
  progress: { fontSize: 14, color: colors.textDim, marginTop: 2, marginBottom: 8 },
  section: { fontSize: 13, fontWeight: '700', color: colors.textDim, textTransform: 'uppercase', marginTop: 18, marginBottom: 8 },
  row: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card, borderWidth: 1,
    borderColor: colors.border, borderRadius: 12, padding: 10, marginBottom: 8,
  },
  image: { width: 44, height: 44, borderRadius: 8, marginRight: 12 },
  imageEmpty: { backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 15, fontWeight: '600', color: colors.text },
  from: { fontSize: 13, color: colors.textDim, marginTop: 1 },
  thank: { backgroundColor: colors.primary, borderRadius: 16, paddingVertical: 7, paddingHorizontal: 14, marginLeft: 8 },
  thankText: { color: colors.onPrimary, fontWeight: '700', fontSize: 13 },
  thanked: {
    flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: colors.successBg,
    borderRadius: 16, paddingVertical: 7, paddingHorizontal: 12, marginLeft: 8,
  },
  thankedText: { fontWeight: '700', fontSize: 13 },
  note: { fontSize: 13, color: colors.textDim, marginTop: 4 },
  add: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
  link: { fontSize: 14, fontWeight: '700', color: colors.primary },
  privacy: { fontSize: 12, color: colors.textDim, marginTop: 16, textAlign: 'center' },
});
