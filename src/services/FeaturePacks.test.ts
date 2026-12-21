import AsyncStorage from '@react-native-async-storage/async-storage';
import { FEATURE_PACKS, FEATURE_PACKS_STORAGE_KEY, FeaturePackService } from './FeaturePacks';
import { FeatureFlags } from '../constants/featureFlags';

beforeEach(async () => {
  FeaturePackService._reset();
  await AsyncStorage.clear();
});

describe('FeaturePackService', () => {
  it('has every pack on by default, and allows flags in no pack', async () => {
    await FeaturePackService.load();
    expect(FEATURE_PACKS.every(pack => FeaturePackService.isPackOn(pack.id))).toBe(true);
    expect(FeaturePackService.allowsFlag(FeatureFlags.claimStages)).toBe(true);
    expect(FeaturePackService.allowsFlag(FeatureFlags.notifications)).toBe(true);
  });

  it('blocks every flag of a pack turned off, and remembers it', async () => {
    await FeaturePackService.setPackOn('occasions', false);
    expect(FeaturePackService.allowsFlag(FeatureFlags.occasions)).toBe(false);
    expect(FeaturePackService.allowsFlag(FeatureFlags.thankYous)).toBe(false);
    expect(FeaturePackService.allowsFlag(FeatureFlags.claimStages)).toBe(true);
    expect(JSON.parse((await AsyncStorage.getItem(FEATURE_PACKS_STORAGE_KEY))!)).toEqual(['occasions']);

    FeaturePackService._reset(); // as on the next launch
    await FeaturePackService.load();
    expect(FeaturePackService.isPackOn('occasions')).toBe(false);

    await FeaturePackService.setPackOn('occasions', true);
    expect(FeaturePackService.allowsFlag(FeatureFlags.thankYous)).toBe(true);
  });

  it('ignores a damaged saved value', async () => {
    await AsyncStorage.setItem(FEATURE_PACKS_STORAGE_KEY, '{not json');
    await FeaturePackService.load();
    expect(FeaturePackService.isPackOn('gift-progress')).toBe(true);
  });

  it('tells subscribers about a change', async () => {
    const listener = jest.fn();
    FeaturePackService.subscribe(listener);
    await FeaturePackService.setPackOn('gift-progress', false);
    expect(listener).toHaveBeenCalled();
  });

  it('never makes safety, sign-in or notification flags optional', () => {
    const optional = FEATURE_PACKS.flatMap(pack => pack.flags);
    for (const flag of [
      FeatureFlags.notifications,
      FeatureFlags.under13ProfilePhotos,
      FeatureFlags.under13ItemPhotos,
      FeatureFlags.under13ListCovers,
      FeatureFlags.googleSignIn,
      FeatureFlags.inviteLinks,
    ]) {
      expect(optional).not.toContain(flag);
    }
    // Each flag belongs to one pack at most.
    expect(new Set(optional).size).toBe(optional.length);
  });
});
