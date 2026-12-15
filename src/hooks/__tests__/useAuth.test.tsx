import React from 'react';
import { create, act } from 'react-test-renderer';
import { Alert, Linking } from 'react-native';
import { AuthProvider, useAuth } from '../useAuth';

type Listener = (event: string, session: any) => void;
let listener: Listener;
let currentSession: any = null;
let urlListener: ((event: { url: string }) => void) | undefined;
let initialUrl: string | null = null;

jest.mock('../../api/supabase', () => ({
  supabase: {
    auth: {
      getSession: jest.fn(),
      onAuthStateChange: jest.fn(),
      updateUser: jest.fn(),
      setSession: jest.fn(),
      signOut: jest.fn(),
    },
  },
}));
jest.mock('../../config/posthog', () => ({ posthog: null }));
jest.mock('../../services/PushNotificationService', () => ({
  PushNotificationService: { unregister: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('../../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../../services/AnalyticsConsent', () => ({
  AnalyticsConsent: { apply: jest.fn(), pause: jest.fn(), capture: jest.fn() },
}));
jest.mock('../../services/UserService', () => ({
  UserService: {
    getUserProfile: jest.fn(),
    createUserProfile: jest.fn(),
  },
  createDefaultUser: jest.fn(),
}));

import { supabase } from '../../api/supabase';
import { UserService } from '../../services/UserService';
import { PushNotificationService } from '../../services/PushNotificationService';
import { AnalyticsConsent } from '../../services/AnalyticsConsent';

const auth = supabase.auth as unknown as Record<string, jest.Mock>;
const recoverySession = { user: { id: 'uid-1', email: 'jane@example.com' } };
const profile = { uid: 'uid-1', displayName: 'jane' };

const renderProvider = async () => {
  let ctx: ReturnType<typeof useAuth> = undefined as any;
  const Probe = () => {
    ctx = useAuth();
    return null;
  };
  await act(async () => {
    create(<AuthProvider><Probe /></AuthProvider>);
  });
  return () => ctx;
};

describe('AuthProvider password recovery', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    currentSession = null;
    initialUrl = null;
    urlListener = undefined;
    jest.spyOn(Linking, 'getInitialURL').mockImplementation(async () => initialUrl);
    jest.spyOn(Linking, 'addEventListener').mockImplementation(((_type: string, cb: any) => {
      urlListener = cb;
      return { remove: jest.fn() };
    }) as any);
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    // Mirrors auth-js: setSession saves the session, then emits SIGNED_IN.
    auth.setSession.mockImplementation(async () => {
      currentSession = recoverySession;
      listener('SIGNED_IN', recoverySession);
      return { error: null };
    });
    auth.getSession.mockImplementation(async () => ({ data: { session: currentSession } }));
    auth.onAuthStateChange.mockImplementation((cb: Listener) => {
      listener = cb;
      return { data: { subscription: { unsubscribe: jest.fn() } } };
    });
    auth.updateUser.mockImplementation(async () => {
      listener('USER_UPDATED', recoverySession);
      return { error: null };
    });
    auth.signOut.mockImplementation(async () => {
      currentSession = null;
      listener('SIGNED_OUT', null);
      return { error: null };
    });
    (UserService.getUserProfile as jest.Mock).mockResolvedValue(profile);
  });

  const resetLink =
    'giftlistapp://reset-password#access_token=acc&expires_in=3600&refresh_token=ref&token_type=bearer&type=recovery';

  const openResetLink = async () => {
    await act(async () => {
      urlListener!({ url: resetLink });
    });
  };

  test('a reset link that Supabase rejects leaves recovery off', async () => {
    auth.setSession.mockResolvedValue({ error: { message: 'Invalid Refresh Token' } });
    const get = await renderProvider();
    await openResetLink();
    expect(Alert.alert).toHaveBeenCalledWith('Reset Link Not Valid', expect.any(String));
    expect(get().isRecoveringPassword).toBe(false);
    expect(UserService.getUserProfile).not.toHaveBeenCalled();
  });

  test('a failed password save keeps recovery on so the user can retry', async () => {
    const get = await renderProvider();
    await openResetLink();
    auth.updateUser.mockResolvedValueOnce({
      error: { message: 'New password should be different from the old password.' },
    });

    await act(async () => {
      await expect(get().setNewPassword('old-secret')).rejects.toThrow('must be different');
    });
    expect(get().isRecoveringPassword).toBe(true);
    expect(get().user).toBeNull();
  });

  test('cancelling recovery signs out of the recovery session on this device', async () => {
    const get = await renderProvider();
    await openResetLink();

    await act(async () => {
      await get().cancelPasswordRecovery();
    });
    expect(PushNotificationService.unregister).toHaveBeenCalled();
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(get().isRecoveringPassword).toBe(false);
    expect(get().session).toBeNull();
    expect(UserService.getUserProfile).not.toHaveBeenCalled();
  });

  test('opening the reset link at launch asks for a new password before signing in', async () => {
    initialUrl = resetLink;
    const get = await renderProvider();

    expect(auth.setSession).toHaveBeenCalledWith({ access_token: 'acc', refresh_token: 'ref' });
    expect(get().isRecoveringPassword).toBe(true);
    expect(get().user).toBeNull();
    expect(get().loading).toBe(false);
    expect(UserService.getUserProfile).not.toHaveBeenCalled();

    await act(async () => {
      await get().setNewPassword('new-secret');
    });
    expect(get().isRecoveringPassword).toBe(false);
    expect(get().user).toEqual(profile);
  });

  test('opening the reset link while the app is running starts recovery once', async () => {
    const get = await renderProvider();
    await act(async () => {
      urlListener!({ url: resetLink });
      urlListener!({ url: resetLink });
    });
    expect(auth.setSession).toHaveBeenCalledTimes(1);
    expect(get().isRecoveringPassword).toBe(true);
  });

  test('an expired reset link explains itself and does not start recovery', async () => {
    initialUrl =
      'giftlistapp://reset-password#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired';
    const get = await renderProvider();
    expect(Alert.alert).toHaveBeenCalledWith('Reset Link Not Valid', expect.stringMatching(/expired/));
    expect(auth.setSession).not.toHaveBeenCalled();
    expect(get().isRecoveringPassword).toBe(false);
  });

  test('a token refresh keeps the app mounted and does not reload the profile', async () => {
    currentSession = recoverySession;
    const get = await renderProvider();
    expect(get().user).toEqual(profile);
    expect(UserService.getUserProfile).toHaveBeenCalledTimes(1);

    const loadingDuringRefresh: boolean[] = [];
    await act(async () => {
      listener('TOKEN_REFRESHED', recoverySession);
      loadingDuringRefresh.push(get().loading);
    });
    expect(loadingDuringRefresh).toEqual([false]);
    expect(get().loading).toBe(false);
    expect(UserService.getUserProfile).toHaveBeenCalledTimes(1);

    await act(async () => {
      listener('SIGNED_IN', { user: { id: 'uid-2', email: 'sam@example.com' } });
    });
    expect(UserService.getUserProfile).toHaveBeenLastCalledWith('uid-2');
  });

  test('other links are ignored', async () => {
    initialUrl = 'giftlistapp://something-else';
    const get = await renderProvider();
    expect(auth.setSession).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(get().isRecoveringPassword).toBe(false);
  });
});

describe('AuthProvider profile loading', () => {
  const session = { user: { id: 'uid-1', email: 'jane@example.com' } };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
    jest.spyOn(Linking, 'addEventListener').mockImplementation((() => ({ remove: jest.fn() })) as any);
    auth.getSession.mockResolvedValue({ data: { session } });
    auth.onAuthStateChange.mockImplementation((cb: Listener) => {
      listener = cb;
      return { data: { subscription: { unsubscribe: jest.fn() } } };
    });
    (UserService.getUserProfile as jest.Mock).mockResolvedValue(profile);
  });

  test('loads the profile once at launch, even though Supabase also sends INITIAL_SESSION', async () => {
    const get = await renderProvider();
    await act(async () => {
      listener('INITIAL_SESSION', session);
    });
    expect(UserService.getUserProfile).toHaveBeenCalledTimes(1);
    expect(get().user).toEqual(profile);
  });

  test('signing in as someone else after signing out loads their profile', async () => {
    await renderProvider();
    await act(async () => {
      listener('SIGNED_OUT', null);
    });
    await act(async () => {
      listener('SIGNED_IN', { user: { id: 'uid-2', email: 'sam@example.com' } });
    });
    expect(UserService.getUserProfile).toHaveBeenLastCalledWith('uid-2');
  });
});

describe('AuthProvider analytics consent', () => {
  const session = { user: { id: 'uid-1', email: 'kid@example.com' } };
  // The row the database creates at sign-up, before the full profile is saved.
  const blankRow = { uid: 'uid-1', minorProtection: { isMinor: false } };
  const savedChild = { uid: 'uid-1', minorProtection: { isMinor: true } };
  const consent = AnalyticsConsent as unknown as Record<string, jest.Mock>;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
    jest.spyOn(Linking, 'addEventListener').mockImplementation((() => ({ remove: jest.fn() })) as any);
    auth.onAuthStateChange.mockImplementation((cb: Listener) => {
      listener = cb;
      return { data: { subscription: { unsubscribe: jest.fn() } } };
    });
  });

  test('applies the profile loaded at launch, and only once it has loaded', async () => {
    auth.getSession.mockResolvedValue({ data: { session } });
    (UserService.getUserProfile as jest.Mock).mockResolvedValue(profile);
    await renderProvider();
    expect(consent.apply).toHaveBeenCalledWith(profile);
    expect(consent.apply).not.toHaveBeenCalledWith(null);
  });

  test("mid-sign-up, never applies the blank row; applies the child's saved profile", async () => {
    auth.getSession.mockResolvedValue({ data: { session: null } });
    const get = await renderProvider();
    consent.apply.mockClear();

    act(() => get().beginSignUp());
    expect(consent.pause).toHaveBeenCalled();

    // Registering signs in: the provider loads the blank row.
    (UserService.getUserProfile as jest.Mock).mockResolvedValue(blankRow);
    await act(async () => {
      listener('SIGNED_IN', session);
    });
    expect(consent.apply).not.toHaveBeenCalled();

    // The full profile is saved; finishing reads it back.
    auth.getSession.mockResolvedValue({ data: { session } });
    (UserService.getUserProfile as jest.Mock).mockResolvedValue(savedChild);
    await act(async () => {
      await get().finishSignUp();
    });
    expect(get().user).toEqual(savedChild);
    expect(consent.apply).toHaveBeenCalledWith(savedChild);
    expect(consent.apply).not.toHaveBeenCalledWith(blankRow);
  });

  test('a blank-row read that finishes after the saved profile is ignored', async () => {
    auth.getSession.mockResolvedValue({ data: { session: null } });
    const get = await renderProvider();
    act(() => get().beginSignUp());

    let returnBlankRow!: (row: unknown) => void;
    (UserService.getUserProfile as jest.Mock).mockReturnValueOnce(
      new Promise((resolve) => { returnBlankRow = resolve; }),
    );
    await act(async () => {
      listener('SIGNED_IN', session);
    });

    auth.getSession.mockResolvedValue({ data: { session } });
    (UserService.getUserProfile as jest.Mock).mockResolvedValueOnce(savedChild);
    await act(async () => {
      await get().finishSignUp();
    });
    await act(async () => {
      returnBlankRow(blankRow);
    });

    expect(get().user).toEqual(savedChild);
    expect(consent.apply).not.toHaveBeenCalledWith(blankRow);
  });
});
