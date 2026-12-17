import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { HapticsService, HAPTICS_STORAGE_KEY } from './HapticsService';

jest.mock('expo-haptics', () => ({
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  impactAsync: jest.fn().mockResolvedValue(undefined),
  NotificationFeedbackType: { Success: 'success' },
  ImpactFeedbackStyle: { Light: 'light' },
}));

const mocked = jest.mocked(Haptics);

beforeEach(async () => {
  HapticsService._reset();
  jest.clearAllMocks();
  await AsyncStorage.clear();
});

describe('HapticsService', () => {
  it('is on by default and buzzes on a claim', async () => {
    await HapticsService.claimToggled('claimed');
    expect(mocked.notificationAsync).toHaveBeenCalledWith('success');
  });

  it('taps lightly on an unclaim', async () => {
    await HapticsService.claimToggled('unclaimed');
    expect(mocked.impactAsync).toHaveBeenCalledWith('light');
    expect(mocked.notificationAsync).not.toHaveBeenCalled();
  });

  it('stays quiet once turned off, and remembers it', async () => {
    await HapticsService.setEnabled(false);
    await HapticsService.claimToggled('claimed');
    expect(mocked.notificationAsync).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(HAPTICS_STORAGE_KEY)).toBe('false');

    HapticsService._reset(); // as on the next launch
    expect(await HapticsService.load()).toBe(false);
  });

  it('ignores a phone that cannot vibrate', async () => {
    mocked.notificationAsync.mockRejectedValueOnce(new Error('no motor'));
    await expect(HapticsService.claimToggled('claimed')).resolves.toBeUndefined();
  });

  it('tells subscribers about a change', async () => {
    const listener = jest.fn();
    HapticsService.subscribe(listener);
    await HapticsService.setEnabled(false);
    expect(listener).toHaveBeenCalledWith(false);
  });
});
