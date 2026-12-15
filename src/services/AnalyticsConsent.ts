/**
 * AnalyticsConsent.ts
 *
 * Decides whether PostHog may record what the signed-in user does:
 * - never for accounts of children under 13 (`minorProtection.isMinor`);
 * - not for anyone who turned off "Share usage data" (Settings › Privacy);
 * - not while signed out, or while a sign-up is still saving the profile,
 *   since until then the app doesn't know whose account it is or their age.
 *
 * PostHog starts switched off (`defaultOptIn: false` in config/posthog.ts),
 * and useAuth calls `apply` with each confirmed profile. Opting out stops
 * every PostHog event, screen view, tap, error report and log, but feature
 * flags still load for the account (the under-13 photo flags need them).
 *
 * Events from the moment before the profile is known, such as `logged_in`
 * and `signed_up`, go through `capture`: they wait here and are sent once
 * `apply` allows it, or dropped if it doesn't.
 */

import { posthog } from '../config/posthog';
import { User } from '../types/models';

type Properties = Record<string, string | number | boolean | null>;

/** At most this many events wait for a decision; later ones are dropped. */
export const MAX_PENDING_EVENTS = 20;

let decided = false;
let pending: { event: string; properties?: Properties }[] = [];

/** Whether this account may be tracked: never under-13s, nor anyone who turned it off. */
export function mayTrack(user: Pick<User, 'minorProtection' | 'analyticsOptOut'> | null | undefined): boolean {
  if (!user) return false;
  return !user.minorProtection?.isMinor && !user.analyticsOptOut;
}

export const AnalyticsConsent = {
  /**
   * Turns PostHog on or off for this confirmed profile, then sends or drops
   * the events waiting for it. `null` (signed out) is the same as `pause`.
   */
  apply(user: User | null): void {
    if (!user) {
      AnalyticsConsent.pause();
      return;
    }
    const waiting = pending;
    pending = [];
    decided = true;
    if (!mayTrack(user)) {
      posthog?.optOut();
      return;
    }
    posthog?.optIn();
    for (const { event, properties } of waiting) posthog?.capture(event, properties);
  },

  /** Stops tracking until the next `apply`, dropping any waiting events. */
  pause(): void {
    decided = false;
    pending = [];
    posthog?.optOut();
  },

  /**
   * Records an event now, or keeps it until `apply` if it isn't yet known
   * whether this account may be tracked. Once it is known, PostHog itself
   * drops events from accounts that aren't tracked.
   */
  capture(event: string, properties?: Properties): void {
    if (decided) {
      posthog?.capture(event, properties);
    } else if (pending.length < MAX_PENDING_EVENTS) {
      pending.push({ event, properties });
    }
  },
};
