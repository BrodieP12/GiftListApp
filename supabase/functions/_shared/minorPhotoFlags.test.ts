import { flagEnabledIn, MINOR_PHOTO_FLAGS, readUploadPurpose } from './minorPhotoFlags';
import { FeatureFlags } from '../../../src/hooks/useFlag';

jest.mock('posthog-react-native', () => ({ useFeatureFlag: jest.fn() }));

describe('minor photo flags', () => {
  it('uses the same flag keys as the app', () => {
    expect(MINOR_PHOTO_FLAGS).toEqual({
      profile_photo: FeatureFlags.under13ProfilePhotos,
      item_photo: FeatureFlags.under13ItemPhotos,
      list_cover: FeatureFlags.under13ListCovers,
    });
  });

  it('reads the upload purpose, defaulting to an item photo', () => {
    expect(readUploadPurpose({ purpose: 'list_cover' })).toBe('list_cover');
    expect(readUploadPurpose({ purpose: 'item_photo' })).toBe('item_photo');
    expect(readUploadPurpose({ purpose: 'profile_photo' })).toBe('item_photo');
    expect(readUploadPurpose({})).toBe('item_photo');
    expect(readUploadPurpose(null)).toBe('item_photo');
  });

  it("is on only when PostHog's answer says so", () => {
    const flag = 'under-13-item-photos';
    expect(flagEnabledIn({ flags: { [flag]: { key: flag, enabled: true } } }, flag)).toBe(true);
    expect(flagEnabledIn({ flags: { [flag]: { key: flag, enabled: false } } }, flag)).toBe(false);
    expect(flagEnabledIn({ flags: { [flag]: { key: flag, enabled: true, failed: true } } }, flag)).toBe(false);
    expect(flagEnabledIn({ flags: {} }, flag)).toBe(false);
    expect(flagEnabledIn({ featureFlags: { [flag]: true } }, flag)).toBe(false);
    expect(flagEnabledIn(null, flag)).toBe(false);
  });
});
