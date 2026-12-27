/**
 * FeaturePacks.ts
 *
 * Optional features the user can turn off (Settings › Features), for anyone
 * who finds the app busier than they need. Each pack groups one or more
 * PostHog feature flags (see `useFlag`): a flag is on only while PostHog has
 * it on AND the user hasn't turned its pack off, so turning a pack off hides
 * everything behind those flags, exactly as if the flag were off.
 *
 * Every pack is on by default. Turning one off deletes nothing: claims,
 * pledges, exchanges and chats stay where they are, and come back when the
 * pack is turned on again. The choice is saved on this device only, like the
 * theme and vibration settings.
 *
 * To make another flagged feature optional, add a pack here. Leave out flags
 * that guard safety or sign-in (the under-13 photo flags, Google sign-in,
 * invite links) and notifications, which have their own settings page.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { FeatureFlags } from '../constants/featureFlags';
import type { FeatureFlag } from '../constants/featureFlags';

export const FEATURE_PACKS_STORAGE_KEY = 'giftlist:featurePacksOff';

/** One optional feature, as the Features screen shows it. */
export interface FeaturePack {
  id: string;
  title: string;
  /** One line on what it does. */
  description: string;
  /** What appears in the app with it, as short bullets. */
  includes: string[];
  /** A FontAwesome5 icon name. */
  icon: string;
  /** The flags this pack switches; it is listed while PostHog has any of them on. */
  flags: FeatureFlag[];
}

/** The optional features, in the order the Features screen lists them. */
export const FEATURE_PACKS: FeaturePack[] = [
  {
    id: 'gift-progress',
    title: 'Gift progress',
    description: 'Reserved, Bought and Delivered in place of a single "Claimed".',
    includes: ['Claim stages on items', 'Reminders to buy what you reserved', 'Arrival pings'],
    icon: 'tasks',
    flags: [FeatureFlags.claimStages],
  },
  {
    id: 'deliveries',
    title: 'Deliveries',
    description: 'Track gifts you ordered by forwarding the order emails.',
    includes: ['Deliveries in Settings', 'Order matches on claimed items'],
    icon: 'shipping-fast',
    flags: [FeatureFlags.emailTracking],
  },
  {
    id: 'group-gifts',
    title: 'Group gifts',
    description: 'Chip in with other givers towards one bigger gift.',
    includes: ['Pledges on items', "Each group gift's own chat"],
    icon: 'hand-holding-usd',
    flags: [FeatureFlags.groupGifts],
  },
  {
    id: 'price-tools',
    title: 'Price tools',
    description: 'Watch prices and find the same item cheaper elsewhere.',
    includes: ['Price alerts and history', '"Other shops" and "Cheaper at…" hints'],
    icon: 'tags',
    flags: [FeatureFlags.priceTracking, FeatureFlags.comparePrices],
  },
  {
    id: 'occasions',
    title: 'Occasions',
    description: "Give a list a date, and say thank you once it's passed.",
    includes: ['Countdowns and reminders', 'Add to calendar', 'Say what you gave, and thank-yous'],
    icon: 'calendar-alt',
    flags: [FeatureFlags.occasions, FeatureFlags.thankYous],
  },
  {
    id: 'secret-santa',
    title: 'Gift exchanges',
    description: 'Secret Santa: join by code and get a name to buy for.',
    includes: ['Gift exchanges on Home', "Each exchange's own chat"],
    icon: 'gifts',
    flags: [FeatureFlags.secretSanta],
  },
  {
    id: 'group-chats',
    title: 'Group chats',
    description: "Named group chats, and each shared list's givers' chat.",
    includes: ['New group chat', "Givers' chat on shared lists"],
    icon: 'comments',
    flags: [FeatureFlags.groupChats],
  },
  {
    id: 'chat-cards',
    title: 'Chat cards',
    description: 'Send items and lists into a chat as cards.',
    includes: ['"Send in a chat" on items', 'The + in a chat'],
    icon: 'id-card',
    flags: [FeatureFlags.chatCards],
  },
];

/** The pack each optional flag belongs to. */
const PACK_OF_FLAG = new Map<FeatureFlag, string>(
  FEATURE_PACKS.flatMap(pack => pack.flags.map(flag => [flag, pack.id] as const)),
);

const EMPTY: ReadonlySet<string> = new Set();

/** The ids of the packs turned off; empty until `load` finishes. */
let off: ReadonlySet<string> = EMPTY;
let loaded = false;
let loading: Promise<ReadonlySet<string>> | null = null;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach(listener => listener());

export const FeaturePackService = {
  /** Reads the saved choices (once). Every pack is on unless turned off. */
  load(): Promise<ReadonlySet<string>> {
    if (loaded) return Promise.resolve(off);
    if (!loading) {
      loading = AsyncStorage.getItem(FEATURE_PACKS_STORAGE_KEY)
        .then(value => {
          const ids = value ? JSON.parse(value) : [];
          return Array.isArray(ids) ? new Set(ids.filter((id): id is string => typeof id === 'string')) : EMPTY;
        })
        .catch(() => EMPTY)
        .then(saved => {
          // A choice made while this read was in flight wins.
          if (!loaded) {
            loaded = true;
            off = saved;
            emit();
          }
          return off;
        });
    }
    return loading;
  },

  /** Whether a pack is on, as far as is known right now. */
  isPackOn(packId: string): boolean {
    return !off.has(packId);
  },

  /** Whether the user's choices allow `flag`: true for flags in no pack. */
  allowsFlag(flag: FeatureFlag): boolean {
    const packId = PACK_OF_FLAG.get(flag);
    return !packId || !off.has(packId);
  },

  /** Turns a pack on or off and saves the choice on this device. */
  async setPackOn(packId: string, on: boolean): Promise<void> {
    if (on === !off.has(packId) && loaded) return;
    const next = new Set(off);
    if (on) next.delete(packId);
    else next.add(packId);
    off = next;
    loaded = true;
    emit();
    try {
      await AsyncStorage.setItem(FEATURE_PACKS_STORAGE_KEY, JSON.stringify([...next]));
    } catch {
      // Still applies until the app closes; it just won't be remembered.
    }
  },

  /** Calls `listener` whenever a choice changes. Returns an unsubscribe. */
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /** The current set of packs turned off (a new object after each change). */
  snapshot(): ReadonlySet<string> {
    return off;
  },

  /** Test-only: forget the cached choices. */
  _reset() {
    off = EMPTY;
    loaded = false;
    loading = null;
    listeners.clear();
  },
};

/** The ids of the packs the user has turned off, kept up to date. */
export const useFeaturePacksOff = (): ReadonlySet<string> => {
  const value = useSyncExternalStore(FeaturePackService.subscribe, FeaturePackService.snapshot);
  if (!loaded) FeaturePackService.load();
  return value;
};
