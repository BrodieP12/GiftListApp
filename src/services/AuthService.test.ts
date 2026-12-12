import { AuthService, mapAuthError } from './AuthService';
import { CrashLogger } from './LoggingService';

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

describe('mapAuthError', () => {
  beforeEach(() => jest.clearAllMocks());

  // What supabase-js reports when the email provider rejects a reset email:
  // status 500 with the whole HTTP response stringified into the message.
  const rawResponse = JSON.stringify({
    type: 'default',
    status: 500,
    ok: false,
    headers: { map: { 'x-sb-error-code': 'unexpected_failure', 'set-cookie': '__cf_bm=abc' } },
    url: 'https://example.supabase.co/auth/v1/recover',
  });

  test('a failed reset email gets a plain message, not the raw response', async () => {
    auth.resetPasswordForEmail.mockResolvedValue({
      error: { name: 'AuthRetryableFetchError', status: 500, message: rawResponse },
    });
    await expect(AuthService.sendPasswordReset('a@b.co')).rejects.toThrow(
      "We couldn't send the email right now. Please try again in a few minutes.",
    );
    // Reported, without the raw response (it carries headers and cookies).
    expect(CrashLogger.error).toHaveBeenCalledTimes(1);
    const [logged] = (CrashLogger.error as jest.Mock).mock.calls[0];
    expect(String(logged.message)).toContain('status 500');
    expect(String(logged.message)).not.toContain('cookie');
  });

  test('other server failures get a general message', () => {
    expect(mapAuthError({ status: 502, message: 'Bad gateway' })).toBe(
      'Something went wrong on our end. Please try again in a few minutes.',
    );
    expect(mapAuthError(rawResponse)).toBe('Something went wrong on our end. Please try again in a few minutes.');
  });

  test('explains when the built-in email sender refuses an address', () => {
    expect(
      mapAuthError({
        status: 400,
        code: 'email_address_not_authorized',
        message: 'Email address "x@y.co" cannot be used as it is not authorized',
      }),
    ).toBe("We can't send email to this address right now. Please try again later or contact support.");
  });

  test('explains being offline', () => {
    expect(mapAuthError({ name: 'AuthRetryableFetchError', status: 0, message: 'Network request failed' })).toBe(
      "Couldn't connect. Check your internet connection and try again.",
    );
  });

  test('passes short unknown messages through and keeps known ones', () => {
    expect(mapAuthError({ status: 422, message: 'Signups not allowed for this instance' })).toBe(
      'Signups not allowed for this instance',
    );
    expect(mapAuthError({ status: 400, message: 'Invalid login credentials' })).toBe('Invalid email or password.');
    expect(CrashLogger.error).not.toHaveBeenCalled();
  });
});
