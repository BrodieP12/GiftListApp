import React from 'react';
import { create, act } from 'react-test-renderer';
import { AuthProvider, useAuth } from '../useAuth';

type Listener = (event: string, session: any) => void;
let listener: Listener;
let currentSession: any = null;

jest.mock('../../api/supabase', () => ({
  supabase: {
    auth: {
      getSession: jest.fn(),
      onAuthStateChange: jest.fn(),
      verifyOtp: jest.fn(),
      updateUser: jest.fn(),
      signOut: jest.fn(),
    },
  },
}));
jest.mock('../../config/posthog', () => ({ posthog: null }));
jest.mock('../../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../../services/UserService', () => ({
  UserService: {
    getUserProfile: jest.fn(),
    createUserProfile: jest.fn(),
  },
  createDefaultUser: jest.fn(),
}));

import { supabase } from '../../api/supabase';
import { UserService } from '../../services/UserService';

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
    auth.getSession.mockImplementation(async () => ({ data: { session: currentSession } }));
    auth.onAuthStateChange.mockImplementation((cb: Listener) => {
      listener = cb;
      return { data: { subscription: { unsubscribe: jest.fn() } } };
    });
    // Mirrors auth-js: verifyOtp saves the session, then emits PASSWORD_RECOVERY.
    auth.verifyOtp.mockImplementation(async () => {
      currentSession = recoverySession;
      listener('PASSWORD_RECOVERY', recoverySession);
      return { error: null };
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

  test('a verified code does not sign the user in until the password is saved', async () => {
    const get = await renderProvider();

    await act(async () => {
      await get().verifyRecoveryCode('jane@example.com', '123456');
    });
    expect(get().isRecoveringPassword).toBe(true);
    expect(get().user).toBeNull();
    expect(get().loading).toBe(false);
    expect(UserService.getUserProfile).not.toHaveBeenCalled();

    await act(async () => {
      await get().setNewPassword('new-secret');
    });
    expect(auth.updateUser).toHaveBeenCalledWith({ password: 'new-secret' });
    expect(get().isRecoveringPassword).toBe(false);
    expect(UserService.getUserProfile).toHaveBeenCalledWith('uid-1');
    expect(get().user).toEqual(profile);
  });

  test('a rejected code leaves recovery off', async () => {
    auth.verifyOtp.mockResolvedValue({ error: { message: 'Token has expired or is invalid' } });
    const get = await renderProvider();

    await act(async () => {
      await expect(get().verifyRecoveryCode('jane@example.com', '000000')).rejects.toThrow(
        'That code is incorrect or has expired.',
      );
    });
    expect(get().isRecoveringPassword).toBe(false);
  });

  test('a failed password save keeps recovery on so the user can retry', async () => {
    const get = await renderProvider();
    await act(async () => {
      await get().verifyRecoveryCode('jane@example.com', '123456');
    });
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
    await act(async () => {
      await get().verifyRecoveryCode('jane@example.com', '123456');
    });

    await act(async () => {
      await get().cancelPasswordRecovery();
    });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(get().isRecoveringPassword).toBe(false);
    expect(get().session).toBeNull();
    expect(UserService.getUserProfile).not.toHaveBeenCalled();
  });
});
