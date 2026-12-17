/**
 * HapticsService.ts
 *
 * Short vibrations for moments worth feeling (#113): claiming or unclaiming
 * an item. On by default; the user can turn them off in Settings ›
 * Appearance. The choice is saved on this phone only, like the theme.
 *
 * Vibrations are best effort: a phone without a vibration motor, or an error
 * from the native module, is ignored.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';

export const HAPTICS_STORAGE_KEY = 'giftlist:hapticsEnabled';

/** The saved choice, once read. Null until `load` finishes: treated as on. */
let enabled: boolean | null = null;
let loading: Promise<boolean> | null = null;
const listeners = new Set<(on: boolean) => void>();

export const HapticsService = {
  /** Reads the saved choice (once). On unless the user turned it off. */
  load(): Promise<boolean> {
    if (enabled !== null) return Promise.resolve(enabled);
    if (!loading) {
      loading = AsyncStorage.getItem(HAPTICS_STORAGE_KEY)
        .then((value) => value !== 'false')
        .catch(() => true)
        .then((on) => {
          // A choice made while this read was in flight wins.
          if (enabled === null) enabled = on;
          return enabled;
        });
    }
    return loading;
  },

  /** Whether vibrations are on, as far as is known right now. */
  isEnabled(): boolean {
    return enabled ?? true;
  },

  /** Turns vibrations on or off and saves the choice on this phone. */
  async setEnabled(on: boolean): Promise<void> {
    enabled = on;
    listeners.forEach((listener) => listener(on));
    try {
      await AsyncStorage.setItem(HAPTICS_STORAGE_KEY, String(on));
    } catch {
      // Still applies for this session; it just won't be remembered.
    }
  },

  /** Calls `listener` whenever the choice changes. Returns an unsubscribe. */
  subscribe(listener: (on: boolean) => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /**
   * A claim or unclaim went through: a success buzz for a claim, a lighter
   * tap for an unclaim.
   */
  async claimToggled(action: 'claimed' | 'unclaimed'): Promise<void> {
    if (!(await this.load())) return;
    try {
      if (action === 'claimed') {
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } else {
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
    } catch {
      // No vibration motor, or vibration unavailable: nothing to do.
    }
  },

  /** Test-only: forget the cached choice. */
  _reset() {
    enabled = null;
    loading = null;
    listeners.clear();
  },
};

/** The vibration setting and a setter, for the Settings screen. */
export const useHapticsSetting = (): [boolean, (on: boolean) => void] => {
  const [on, setOn] = useState(HapticsService.isEnabled());
  useEffect(() => {
    let active = true;
    HapticsService.load().then((value) => {
      if (active) setOn(value);
    });
    const unsubscribe = HapticsService.subscribe(setOn);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);
  return [on, (value: boolean) => { HapticsService.setEnabled(value); }];
};
