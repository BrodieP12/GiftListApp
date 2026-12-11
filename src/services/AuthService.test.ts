import { AuthService } from './AuthService';

jest.mock('./LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));

jest.mock('../api/supabase', () => ({
  supabase: {
    auth: {
      resetPasswordForEmail: jest.fn(),
      updateUser: jest.fn(),
      setSession: jest.fn(),
    },
  },
}));

import { supabase } from '../api/supabase';

const auth = supabase.auth as unknown as Record<string, jest.Mock>;

describe('AuthService password reset', () => {
  beforeEach(() => jest.clearAllMocks());

  test('sends the reset link to the normalized email', async () => {
    auth.resetPasswordForEmail.mockResolvedValue({ error: null });
    await AuthService.sendPasswordReset('  Jane@Example.COM ');
    // The link in the email must come back into the app.
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith('jane@example.com', {
      redirectTo: 'giftlistapp://reset-password',
    });
  });

  test('explains the resend rate limit', async () => {
    auth.resetPasswordForEmail.mockResolvedValue({
      error: { message: 'For security purposes, you can only request this after 42 seconds.' },
    });
    await expect(AuthService.sendPasswordReset('a@b.co')).rejects.toThrow(
      'Please wait a minute before requesting another email.',
    );
  });

  test('updates the password and explains reusing the old one', async () => {
    auth.updateUser.mockResolvedValueOnce({ error: null });
    await AuthService.updatePassword('new-secret');
    expect(auth.updateUser).toHaveBeenCalledWith({ password: 'new-secret' });

    auth.updateUser.mockResolvedValueOnce({
      error: { message: 'New password should be different from the old password.' },
    });
    await expect(AuthService.updatePassword('same')).rejects.toThrow(
      'Your new password must be different from your old one.',
    );
  });

  test('starts a recovery session from the tokens in a reset link', async () => {
    auth.setSession.mockResolvedValue({ error: null });
    await AuthService.startRecoveryFromLink('access', 'refresh');
    expect(auth.setSession).toHaveBeenCalledWith({ access_token: 'access', refresh_token: 'refresh' });
  });
});
