import { supabase } from '../api/supabase';
import { CrashLogger } from './LoggingService';
import { PASSWORD_RESET_REDIRECT_URL } from './PasswordResetLink';

/**
 * Wraps Supabase Auth calls for email/password authentication and maps its
 * raw error strings to user-friendly messages. This is the only module that
 * should talk to `supabase.auth` directly for login/registration — screens
 * call these methods rather than the Supabase client so error copy and
 * email normalization stay consistent everywhere.
 *
 * Business rule: emails are always trimmed and lowercased before being sent
 * to Supabase so that lookups (login, sign-up) are case-insensitive
 * and don't fail due to accidental whitespace.
 */
export const AuthService = {
  /**
   * Signs the user in with email/password.
   * Throws a user-friendly Error (via `mapAuthError`) on failure — callers
   * should catch and display `error.message` directly.
   */
  async login(email: string, password: string): Promise<void> {
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });
    if (error) throw new Error(mapAuthError(error.message));
  },

  /**
   * Creates a new Supabase Auth user.
   *
   * Note: this returns the newly created `{ id, email }` directly from the
   * signUp response rather than the caller calling `supabase.auth.getUser()`
   * afterward — immediately after signUp there is no active session yet
   * (until the user confirms email or auto-confirm is enabled), so
   * `getUser()` would fail. Callers (e.g. CreateProfile) must use this
   * return value to create the user's profile row.
   */
  async register(email: string, password: string): Promise<{ id: string; email: string }> {
    const { data, error } = await supabase.auth.signUp({
      email: email.trim().toLowerCase(),
      password,
    });
    if (error) throw new Error(mapAuthError(error.message));
    if (!data.user) throw new Error('Sign up did not return a user.');
    // With email confirmation on, Supabase hides "already registered" and
    // returns a user with no identities instead of an error.
    if (data.user.identities?.length === 0) {
      throw new Error(mapAuthError('User already registered'));
    }
    return { id: data.user.id, email: data.user.email ?? email };
  },

  /**
   * Signs the current user out. Failures are logged but never thrown —
   * logout should always succeed from the UI's perspective (worst case the
   * local session is cleared even if the network call fails).
   */
  async logout(): Promise<void> {
    try {
      await supabase.auth.signOut();
    } catch (error) {
      CrashLogger.error(error, 'AuthService.logout');
    }
  },

  /**
   * Emails a password-reset link to `email` (ResetPasswordScreen). Tapping
   * the link opens the app at `PASSWORD_RESET_REDIRECT_URL`, which `useAuth`
   * turns into a recovery session (see PasswordResetLink.ts). The email also
   * carries a code for people reading it on another device
   * (supabase/templates/recovery.html).
   *
   * Supabase reports success whether or not an account exists for the
   * email, so callers must not tell the user that the account exists.
   */
  async sendPasswordReset(email: string): Promise<void> {
    const { error } = await supabase.auth.resetPasswordForEmail(
      email.trim().toLowerCase(),
      { redirectTo: PASSWORD_RESET_REDIRECT_URL }
    );
    if (error) throw new Error(mapAuthError(error.message));
  },

  /**
   * Starts a recovery session from the tokens in an opened reset link.
   * Call this through `useAuth`, which handles opened links itself.
   */
  async startRecoveryFromLink(accessToken: string, refreshToken: string): Promise<void> {
    const { error } = await supabase.auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken,
    });
    if (error) throw new Error(mapAuthError(error.message));
  },

  /**
   * Checks the code from the reset email (the fallback for people reading
   * the email on another device). On success Supabase
   * starts a short-lived recovery session for the account and emits
   * `PASSWORD_RECOVERY`, which lets `updatePassword` set the new password.
   * Call this through `useAuth().verifyRecoveryCode`, not directly, so the
   * app does not treat the recovery session as a normal sign-in.
   */
  async verifyPasswordResetCode(email: string, code: string): Promise<void> {
    const { error } = await supabase.auth.verifyOtp({
      email: email.trim().toLowerCase(),
      token: code.replace(/\s/g, ''),
      type: 'recovery',
    });
    if (error) throw new Error(mapAuthError(error.message));
  },

  /**
   * Sets a new password for the currently signed-in (or recovering) user.
   * Call this through `useAuth().setNewPassword` during password recovery.
   */
  async updatePassword(password: string): Promise<void> {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw new Error(mapAuthError(error.message));
  },
};

/**
 * Translates raw Supabase Auth error messages into copy suitable for
 * display to end users. Unrecognized messages are passed through as-is so
 * new/unexpected Supabase errors are never silently swallowed.
 */
function mapAuthError(message: string): string {
  if (message.includes('Invalid login credentials')) return 'Invalid email or password.';
  if (message.includes('Email not confirmed')) return 'Please confirm your email before logging in.';
  if (message.includes('User already registered')) return 'An account with this email already exists.';
  if (message.includes('Password should be at least')) return 'Password must be at least 6 characters.';
  if (message.includes('Too many requests')) return 'Too many attempts. Try again later.';
  if (/rate limit|only request this after/i.test(message)) {
    return 'Please wait a minute before requesting another code.';
  }
  if (/token has expired or is invalid|otp.*(expired|invalid)/i.test(message)) {
    return 'That code is incorrect or has expired. Request a new one.';
  }
  if (message.includes('should be different from the old password')) {
    return 'Your new password must be different from your old one.';
  }
  if (/auth session missing/i.test(message)) {
    return 'Your reset session has expired. Request a new code.';
  }
  return message;
}
