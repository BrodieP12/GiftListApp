import * as Updates from 'expo-updates';
import {
  OtaUpdateService,
  OTA_APPLY_AFTER_BACKGROUND_MS,
  shouldApplyOnResume,
} from './OtaUpdateService';

jest.mock('expo-updates', () => ({
  isEnabled: true,
  checkForUpdateAsync: jest.fn(),
  fetchUpdateAsync: jest.fn(),
  reloadAsync: jest.fn(),
}));

jest.mock('./LoggingService', () => ({
  AppLogger: { info: jest.fn() },
  CrashLogger: { error: jest.fn() },
}));

const mocked = Updates as jest.Mocked<typeof Updates>;

describe('shouldApplyOnResume', () => {
  const now = 10_000_000;

  it('applies when an update is waiting and the user was away long enough', () => {
    expect(shouldApplyOnResume(true, now - OTA_APPLY_AFTER_BACKGROUND_MS, now)).toBe(true);
  });

  it('waits when the user was only away briefly', () => {
    expect(shouldApplyOnResume(true, now - 60_000, now)).toBe(false);
  });

  it('does nothing without a downloaded update', () => {
    expect(shouldApplyOnResume(false, now - OTA_APPLY_AFTER_BACKGROUND_MS * 2, now)).toBe(false);
  });

  it('does nothing if the app was never backgrounded', () => {
    expect(shouldApplyOnResume(true, null, now)).toBe(false);
  });
});

describe('OtaUpdateService.fetchUpdate', () => {
  // OTA is skipped in development; these tests cover a release build.
  const g = globalThis as { __DEV__?: boolean };
  const originalDev = g.__DEV__;
  beforeEach(() => {
    g.__DEV__ = false;
    jest.clearAllMocks();
  });
  afterAll(() => {
    g.__DEV__ = originalDev;
  });

  it('downloads an available update', async () => {
    mocked.checkForUpdateAsync.mockResolvedValue({ isAvailable: true } as any);
    mocked.fetchUpdateAsync.mockResolvedValue({ isNew: true, manifest: { id: 'abc' } } as any);
    await expect(OtaUpdateService.fetchUpdate()).resolves.toBe(true);
    expect(mocked.fetchUpdateAsync).toHaveBeenCalled();
  });

  it('skips the download when nothing is newer', async () => {
    mocked.checkForUpdateAsync.mockResolvedValue({ isAvailable: false } as any);
    await expect(OtaUpdateService.fetchUpdate()).resolves.toBe(false);
    expect(mocked.fetchUpdateAsync).not.toHaveBeenCalled();
  });

  it('returns false instead of throwing when offline', async () => {
    mocked.checkForUpdateAsync.mockRejectedValue(new Error('Network request failed'));
    await expect(OtaUpdateService.fetchUpdate()).resolves.toBe(false);
  });

  it('does nothing in development', async () => {
    g.__DEV__ = true;
    await expect(OtaUpdateService.fetchUpdate()).resolves.toBe(false);
    expect(mocked.checkForUpdateAsync).not.toHaveBeenCalled();
  });
});
