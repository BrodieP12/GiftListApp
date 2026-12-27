import { supabase } from '../api/supabase';
import { CrashLogger } from './LoggingService';
import { passwordResetRedirectUrl } from './PasswordResetLink';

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
    if (error) throw new Error(mapAuthError(error));
  },

  /**
   * Creates a new Supabase Auth user.
   *
   * Note: this returns the newly created `{ id, email }` directly from the
   * signUp response rather than the caller calling `supabase.auth.getUser()`
   * afterward — immediately after signUp there is no active session yet
   * (until the user confirms email or auto-confirm is enabled), so
   * `getUser()` would fail. Callers (e.g. CreateProfile) must use this
   * return value to create the user's profile row. `signedIn` is false when
   * the email must be confirmed first.
   */
  async register(email: string, password: string): Promise<{ id: string; email: string; signedIn: boolean }> {
    const { data, error } = await supabase.auth.signUp({
      email: email.trim().toLowerCase(),
      password,
    });
    if (error) throw new Error(mapAuthError(error));
    if (!data.user) throw new Error('Sign up did not return a user.');
    // With email confirmation on, Supabase hides "already registered" and
    // returns a user with no identities instead of an error.
    if (data.user.identities?.length === 0) {
      throw new Error(mapAuthError('User already registered'));
    }
    return { id: data.user.id, email: data.user.email ?? email, signedIn: Boolean(data.session) };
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
   * the link opens the app (or, from the web version, the site's reset page)
   * at `passwordResetRedirectUrl()`, which `useAuth` turns into a recovery
   * session (see PasswordResetLink.ts).
   *
   * Supabase reports success whether or not an account exists for the
   * email, so callers must not tell the user that the account exists.
   */
  async sendPasswordReset(email: string): Promise<void> {
    const { error } = await supabase.auth.resetPasswordForEmail(
      email.trim().toLowerCase(),
      { redirectTo: passwordResetRedirectUrl() }
    );
    if (error) throw new Error(mapAuthError(error, 'email'));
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
    if (error) throw new Error(mapAuthError(error));
  },

  /**
   * Sets a new password for the currently signed-in (or recovering) user.
   * Call this through `useAuth().setNewPassword` during password recovery.
   */
  async updatePassword(password: string): Promise<void> {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw new Error(mapAuthError(error));
  },

  /**
   * Permanently deletes the signed-in user's account and everything in it,
   * through the `delete-account` Edge Function (Google Play requires in-app
   * account deletion). Call this through `useAuth().deleteAccount`, which
   * also stops push notifications and clears the local session.
   *
   * @throws {Error} With a user-facing message if the account was not deleted.
   */
  async deleteAccount(): Promise<void> {
    const { data, error } = await supabase.functions.invoke<{ deleted?: boolean }>('delete-account', {
      method: 'POST',
    });
    if (error || !data?.deleted) {
      CrashLogger.error(error ?? new Error('delete-account returned no confirmation'), 'AuthService.deleteAccount');
      throw new Error("We couldn't delete your account right now. Please try again.");
    }
  },
};

/** The parts of a Supabase Auth error that `mapAuthError` reads. */
interface AuthErrorLike {
  message?: string;
  status?: number;
  code?: string;
  name?: string;
}

/**
 * Translates raw Supabase Auth errors into copy suitable for display to end
 * users. Unrecognized short messages are passed through as-is so new
 * Supabase errors are never silently swallowed, but server failures and
 * unreadable messages get a plain explanation instead: for a 5xx, supabase-js
 * puts the whole HTTP response, headers and all, into `message`.
 *
 * `context` 'email' words server failures for actions that send an email.
 */
export function mapAuthError(error: AuthErrorLike | string, context?: 'email'): string {
  const { message = '', status, code, name } = typeof error === 'string' ? { message: error } : error;

  if (message.includes('Invalid login credentials')) return 'Invalid email or password.';
  if (message.includes('Email not confirmed')) return 'Please confirm your email before logging in.';
  if (message.includes('User already registered')) return 'An account with this email already exists.';
  if (message.includes('Password should be at least')) return 'Password must be at least 6 characters.';
  if (message.includes('Too many requests')) return 'Too many attempts. Try again later.';
  if (/rate limit|only request this after/i.test(message) || code === 'over_email_send_rate_limit') {
    return 'Please wait a minute before requesting another email.';
  }
  if (message.includes('should be different from the old password')) {
    return 'Your new password must be different from your old one.';
  }
  if (/auth session missing/i.test(message)) {
    return 'Your reset session has expired. Request a new reset email.';
  }

  // Supabase's built-in email sender only delivers to the project team's
  // addresses; custom SMTP lifts this.
  if (code === 'email_address_not_authorized' || /email address .*not authorized/i.test(message)) {
    return "We can't send email to this address right now. Please try again later or contact support.";
  }

  // No response at all: offline, or the request never reached Supabase.
  if (/network request failed|failed to fetch|load failed/i.test(message) || (name === 'AuthRetryableFetchError' && !status)) {
    return "Couldn't connect. Check your internet connection and try again.";
  }

  const serverFailure = (status ?? 0) >= 500 || message.trimStart().startsWith('{') || message.length > 200;
  if (serverFailure) {
    // Logged without the message, which can hold the raw response headers.
    CrashLogger.error(
      new Error(`Supabase Auth server error (status ${status ?? 'unknown'}, code ${code ?? 'none'})`),
      context === 'email' ? 'AuthService.sendEmail' : 'AuthService',
    );
    return context === 'email'
      ? "We couldn't send the email right now. Please try again in a few minutes."
      : 'Something went wrong on our end. Please try again in a few minutes.';
  }

  return message;
}
