import * as Updates from 'expo-updates';
import {
  OtaUpdateService,
  OTA_APPLY_AFTER_BACKGROUND_MS,
  OTA_APPLY_REQUEST_TTL_MS,
  shouldApplyOnResume,
} from './OtaUpdateService';

jest.mock('expo-updates', () => ({
  isEnabled: true,
  checkAutomatically: 'ON_ERROR_RECOVERY',
  UpdatesCheckAutomaticallyValue: { ON_LOAD: 'ON_LOAD', ON_ERROR_RECOVERY: 'ON_ERROR_RECOVERY' },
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

describe('OtaUpdateService.updateNow', () => {
  const g = globalThis as { __DEV__?: boolean };
  const originalDev = g.__DEV__;
  beforeEach(() => {
    g.__DEV__ = false;
    jest.clearAllMocks();
    OtaUpdateService.takeApplyRequest();
  });
  afterAll(() => {
    g.__DEV__ = originalDev;
  });

  it('downloads the update and restarts into it', async () => {
    mocked.checkForUpdateAsync.mockResolvedValue({ isAvailable: true } as any);
    mocked.fetchUpdateAsync.mockResolvedValue({ isNew: true } as any);
    await expect(OtaUpdateService.updateNow()).resolves.toBe(true);
    expect(mocked.fetchUpdateAsync).toHaveBeenCalled();
    expect(mocked.reloadAsync).toHaveBeenCalled();
  });

  it('restarts even when the launch check already downloaded it', async () => {
    mocked.checkForUpdateAsync.mockResolvedValue({ isAvailable: true } as any);
    mocked.fetchUpdateAsync.mockResolvedValue({ isNew: false } as any);
    await expect(OtaUpdateService.updateNow()).resolves.toBe(true);
    expect(mocked.reloadAsync).toHaveBeenCalled();
  });

  it('stays put when already up to date, and leaves no request behind', async () => {
    mocked.checkForUpdateAsync.mockResolvedValue({ isAvailable: false } as any);
    await expect(OtaUpdateService.updateNow()).resolves.toBe(false);
    expect(mocked.reloadAsync).not.toHaveBeenCalled();
    expect(OtaUpdateService.takeApplyRequest()).toBe(false);
  });

  it('leaves a short-lived request for UpdateProvider when it cannot download itself', async () => {
    mocked.checkForUpdateAsync.mockRejectedValue(new Error('A check is already in progress'));
    const start = Date.now();
    await expect(OtaUpdateService.updateNow()).resolves.toBe(false);
    expect(mocked.reloadAsync).not.toHaveBeenCalled();
    expect(OtaUpdateService.takeApplyRequest(start + 1000)).toBe(true);
    expect(OtaUpdateService.takeApplyRequest(start + 2000)).toBe(false);
  });

  it('forgets an old request, so a later download never restarts the app unasked', async () => {
    mocked.checkForUpdateAsync.mockRejectedValue(new Error('Network request failed'));
    const start = Date.now();
    await OtaUpdateService.updateNow();
    expect(OtaUpdateService.takeApplyRequest(start + OTA_APPLY_REQUEST_TTL_MS + 60_000)).toBe(false);
  });

  it('does nothing in development', async () => {
    g.__DEV__ = true;
    await expect(OtaUpdateService.updateNow()).resolves.toBe(false);
    expect(mocked.checkForUpdateAsync).not.toHaveBeenCalled();
    expect(OtaUpdateService.takeApplyRequest()).toBe(false);
  });
});

describe('OtaUpdateService.checkOnLaunch', () => {
  const g = globalThis as { __DEV__?: boolean };
  const originalDev = g.__DEV__;
  const updates = Updates as { checkAutomatically: string | null };
  beforeEach(() => {
    g.__DEV__ = false;
    updates.checkAutomatically = 'ON_ERROR_RECOVERY';
    jest.clearAllMocks();
  });
  afterAll(() => {
    g.__DEV__ = originalDev;
  });

  it('checks and downloads at launch when the build leaves that to the app', async () => {
    mocked.checkForUpdateAsync.mockResolvedValue({ isAvailable: true } as any);
    mocked.fetchUpdateAsync.mockResolvedValue({ isNew: true } as any);
    await expect(OtaUpdateService.checkOnLaunch()).resolves.toBe(true);
    expect(mocked.fetchUpdateAsync).toHaveBeenCalled();
  });

  it('leaves it to expo-updates on builds that still check natively (before 1.0.21)', async () => {
    updates.checkAutomatically = 'ON_LOAD';
    await expect(OtaUpdateService.checkOnLaunch()).resolves.toBe(false);
    expect(mocked.checkForUpdateAsync).not.toHaveBeenCalled();
  });

  it('does nothing in development', async () => {
    g.__DEV__ = true;
    await expect(OtaUpdateService.checkOnLaunch()).resolves.toBe(false);
    expect(mocked.checkForUpdateAsync).not.toHaveBeenCalled();
  });
});
