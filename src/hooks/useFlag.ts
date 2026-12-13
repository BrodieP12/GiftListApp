/**
 * useFlag.ts
 *
 * Feature flags, served by PostHog (Feature Flags in the PostHog dashboard).
 * Create a boolean flag there with the same key, then target it at yourself,
 * testers, or a % of users. A flag is OFF until PostHog says it's on, so a
 * missing flag, no network on first launch, or no PostHog key all mean off.
 */

import { useFeatureFlag } from 'posthog-react-native';

/** PostHog feature flags the app reads. */
export const FeatureFlags = {
  /** Event notifications: permission prompt, alerts, and the preferences screen. */
  notifications: 'notifications',
} as const;

/** The name of one feature flag. */
export type FeatureFlag = (typeof FeatureFlags)[keyof typeof FeatureFlags];

/** Whether a feature flag is on for this user (off while loading or unknown). */
export const useFlag = (flag: FeatureFlag): boolean => useFeatureFlag(flag) === true;
