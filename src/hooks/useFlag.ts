/**
 * useFlag.ts
 *
 * Feature flags, served by PostHog (Feature Flags in the PostHog dashboard).
 * Create a boolean flag there with the same key, then target it at yourself,
 * testers, or a % of users. A flag is OFF until PostHog says it's on, so a
 * missing flag, no network on first launch, or no PostHog key all mean off.
 */

import { useFeatureFlag } from 'posthog-react-native';
import { FeatureFlags } from '../constants/featureFlags';
import type { FeatureFlag } from '../constants/featureFlags';
import { useFeaturePacksOff, FeaturePackService } from '../services/FeaturePacks';

export { FeatureFlags };
export type { FeatureFlag };

/**
 * Whether a feature flag is on for this user (off while loading or unknown).
 * A flag in a feature pack the user turned off in Settings › Features reads
 * as off too; see `FeaturePacks`.
 */
export const useFlag = (flag: FeatureFlag): boolean => {
  const remoteOn = useFeatureFlag(flag) === true;
  useFeaturePacksOff(); // re-render when the user's choices change
  return remoteOn && FeaturePackService.allowsFlag(flag);
};

/** Whether PostHog has a flag on, ignoring the user's feature packs. For the Features screen. */
export const useRemoteFlag = (flag: FeatureFlag): boolean => useFeatureFlag(flag) === true;
