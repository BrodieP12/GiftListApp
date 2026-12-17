/** Tests for the 1.0.21 native groundwork services (calendar, share card, Google sign-in). */
import { Platform } from 'react-native';
import * as Calendar from 'expo-calendar';
import * as Sharing from 'expo-sharing';
import { captureRef } from 'react-native-view-shot';
import { GoogleSignin } from '@react-native-google-signin/google-signin';
import { CalendarService, toEvent } from './CalendarService';
import { ShareCardService, SHARE_CARD_SIZE } from './ShareCardService';
import { GoogleSignInService } from './GoogleSignInService';
import { supabase } from '../api/supabase';

jest.mock('expo-calendar', () => ({
  createEventInCalendarAsync: jest.fn(),
  requestCalendarPermissionsAsync: jest.fn(),
  getCalendarsAsync: jest.fn(),
  createEventAsync: jest.fn(),
  EntityTypes: { EVENT: 'event' },
}));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn() }));
jest.mock('react-native-view-shot', () => ({ captureRef: jest.fn() }));
jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: { configure: jest.fn(), hasPlayServices: jest.fn(), signIn: jest.fn(), signOut: jest.fn() },
  isSuccessResponse: (r: { type: string }) => r.type === 'success',
  isErrorWithCode: (e: any) => Boolean(e?.code),
  statusCodes: { IN_PROGRESS: 'IN_PROGRESS', PLAY_SERVICES_NOT_AVAILABLE: 'PLAY_SERVICES_NOT_AVAILABLE' },
}));
jest.mock('../api/supabase', () => ({ supabase: { auth: { signInWithIdToken: jest.fn() } } }));

const cal = jest.mocked(Calendar);

beforeEach(() => jest.clearAllMocks());

describe('CalendarService', () => {
  const occasion = { title: "Sam's birthday", date: new Date(2027, 2, 14, 15, 30) };

  it('makes an all-day event on the date, with a reminder days before', () => {
    const event = toEvent(occasion, 14);
    expect(event.allDay).toBe(true);
    expect(event.startDate).toEqual(new Date(2027, 2, 14));
    expect(event.endDate).toEqual(new Date(2027, 2, 15));
    expect(event.alarms).toEqual([{ relativeOffset: -14 * 24 * 60 }]);
    expect(toEvent(occasion).alarms).toBeUndefined();
  });

  it('opens the calendar app without asking for permission', async () => {
    cal.createEventInCalendarAsync.mockResolvedValue({ action: 'saved', id: 'e1' } as any);
    await expect(CalendarService.openInCalendar(occasion)).resolves.toBe(true);
    expect(cal.requestCalendarPermissionsAsync).not.toHaveBeenCalled();
  });

  it('adds to the primary writable calendar once permission is given (Android)', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    cal.requestCalendarPermissionsAsync.mockResolvedValue({ granted: true } as any);
    cal.getCalendarsAsync.mockResolvedValue([
      { id: 'ro', allowsModifications: false, isPrimary: true },
      { id: 'other', allowsModifications: true, isPrimary: false },
      { id: 'main', allowsModifications: true, isPrimary: true },
    ] as any);
    cal.createEventAsync.mockResolvedValue('event-1');
    await expect(CalendarService.addWithReminder(occasion)).resolves.toBe('event-1');
    expect(cal.createEventAsync).toHaveBeenCalledWith('main', expect.objectContaining({ title: "Sam's birthday" }));
  });

  it('adds nothing without permission', async () => {
    cal.requestCalendarPermissionsAsync.mockResolvedValue({ granted: false } as any);
    await expect(CalendarService.addWithReminder(occasion)).resolves.toBeNull();
    expect(cal.createEventAsync).not.toHaveBeenCalled();
  });
});

describe('ShareCardService', () => {
  const ref = { current: {} as any };

  it('captures the card at story size and shares it', async () => {
    jest.mocked(Sharing.isAvailableAsync).mockResolvedValue(true);
    jest.mocked(captureRef).mockResolvedValue('file:///tmp/card.png');
    await expect(ShareCardService.share(ref)).resolves.toBe(true);
    expect(captureRef).toHaveBeenCalledWith(ref, expect.objectContaining({ format: 'png', ...SHARE_CARD_SIZE }));
    expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///tmp/card.png', expect.objectContaining({ mimeType: 'image/png' }));
  });

  it('says so when sharing files is not possible', async () => {
    jest.mocked(Sharing.isAvailableAsync).mockResolvedValue(false);
    await expect(ShareCardService.share(ref)).resolves.toBe(false);
    expect(captureRef).not.toHaveBeenCalled();
  });
});

describe('GoogleSignInService', () => {
  const g = jest.mocked(GoogleSignin);
  const signInWithIdToken = supabase.auth.signInWithIdToken as jest.Mock;
  const env = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
  afterEach(() => { process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID = env; });

  it('is not available until a web client ID is set', async () => {
    delete process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
    expect(GoogleSignInService.isConfigured()).toBe(false);
    await expect(GoogleSignInService.signIn()).rejects.toThrow('isn’t available');
  });

  it('exchanges the Google ID token for a Supabase session', async () => {
    process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID = 'web-client.apps.googleusercontent.com';
    g.hasPlayServices.mockResolvedValue(true);
    g.signIn.mockResolvedValue({ type: 'success', data: { idToken: 'id-token' } } as any);
    signInWithIdToken.mockResolvedValue({ error: null });
    await expect(GoogleSignInService.signIn()).resolves.toBe('signed-in');
    expect(g.configure).toHaveBeenCalledWith({ webClientId: 'web-client.apps.googleusercontent.com' });
    expect(signInWithIdToken).toHaveBeenCalledWith({ provider: 'google', token: 'id-token' });
  });

  it('reports a cancelled picker without signing in', async () => {
    process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID = 'web-client';
    g.hasPlayServices.mockResolvedValue(true);
    g.signIn.mockResolvedValue({ type: 'cancelled', data: null } as any);
    await expect(GoogleSignInService.signIn()).resolves.toBe('cancelled');
    expect(signInWithIdToken).not.toHaveBeenCalled();
  });
});
