import { isChangedSinceClaimed } from './claims';

describe('isChangedSinceClaimed', () => {
  const claim = { claimedAt: '2026-12-01T10:00:00Z' };

  it('is true when the item was edited after the claim', () => {
    expect(isChangedSinceClaimed({ updatedAt: '2026-12-02T09:00:00Z' }, claim)).toBe(true);
  });

  it('is false when the edit came first, or there was no edit or claim', () => {
    expect(isChangedSinceClaimed({ updatedAt: '2026-11-30T09:00:00Z' }, claim)).toBe(false);
    expect(isChangedSinceClaimed({ updatedAt: null }, claim)).toBe(false);
    expect(isChangedSinceClaimed({ updatedAt: '2026-12-02T09:00:00Z' }, null)).toBe(false);
  });
});
