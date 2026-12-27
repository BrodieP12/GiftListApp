import React, { createContext, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import { Alert, Linking } from 'react-native';
import { Session } from '@supabase/supabase-js';
import { supabase } from '../api/supabase';
import { User } from '../types/models';
import { NotificationPreferences } from '../types/notifications';
import { UserService, createDefaultUser } from '../services/UserService';
import { AuthService } from '../services/AuthService';
import { clearResetLinkFromAddressBar, parseResetLink } from '../services/PasswordResetLink';
import { CrashLogger } from '../services/LoggingService';
import { PushNotificationService } from '../services/PushNotificationService';
import * as Sentry from '@sentry/react-native';
import { posthog } from '../config/posthog';
import { AnalyticsConsent } from '../services/AnalyticsConsent';

/**
 * Auth state/context module.
 *
 * Responsibilities:
 * - Owns the app-wide authentication state: the raw Supabase `Session`
 *   (JWT/refresh token pair from Supabase Auth) and the app-level `User`
 *   profile row (from the Postgres `profiles` table, fetched via
 *   `UserService`). These are kept as two separate pieces of state because
 *   a session can exist for an instant before the corresponding profile
 *   row has been fetched (or created).
 * - Subscribes to `supabase.auth.onAuthStateChange`, which fires for
 *   sign-in, sign-out, token refresh, and (on native/web) session
 *   restoration on app start. This is the single source of truth for
 *   "is the user logged in" for the rest of the app.
 * - Business rule: if a session exists but no `profiles` row does yet
 *   (e.g. a brand-new sign-up, or a user created directly in Supabase
 *   Auth without ever completing profile creation), a default profile is
 *   auto-provisioned via `createDefaultUser` + `UserService.createUserProfile`.
 *   This guarantees screens that read `user` never have to special-case
 *   "authenticated but no profile".
 * - Exposes `logout`, which only calls `supabase.auth.signOut()`; clearing
 *   local `user`/`session` state happens as a side effect of the
 *   `onAuthStateChange` listener firing afterwards (see below), not
 *   directly inside `logout`.
 * - Owns password recovery (forgot password). Opening the reset email's
 *   link (handled here via `Linking`) gives Supabase a real session, but the user hasn't chosen a new password yet. While
 *   recovering, the profile is not loaded and `RootNavigator` shows only
 *   SetNewPasswordScreen. `setNewPassword` ends recovery and signs the user
 *   in; `cancelPasswordRecovery` ends it and signs out.
 */

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  logout: () => Promise<void>;
  updateUserPreferences: (retailers: string[]) => void;
  updateNotificationPreferences: (preferences: NotificationPreferences) => void;
  updateUsername: (username: string) => void;
  updateAutoRefineDetails: (enabled: boolean) => void;
  /** Updates the in-memory profile after the profile photo was set (URL) or removed (null). */
  updatePhotoURL: (photoURL: string | null) => void;
  /** Updates the in-memory profile after "Share usage data" was saved (true = off). */
  updateAnalyticsOptOut: (optOut: boolean) => void;
  updateShareGiftsGiven: (always: boolean) => void;
  /**
   * Call before creating an account: no analytics until `finishSignUp`,
   * since the profile the app loads mid-sign-up doesn't yet say whether the
   * account is a child's.
   */
  beginSignUp: () => void;
  /** Call once the new profile is saved (or sign-up failed): reloads it and applies it. */
  finishSignUp: () => Promise<void>;
  /** True from an accepted reset link until the new password is saved. */
  isRecoveringPassword: boolean;
  /** Saves the new password, ends recovery and signs the user in. */
  setNewPassword: (password: string) => Promise<void>;
  /** Abandons recovery and signs out of the recovery session, if any. */
  cancelPasswordRecovery: () => Promise<void>;
  /** Permanently deletes the account, then signs out on this device. */
  deleteAccount: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  session: null,
  loading: true,
  logout: async () => {},
  updateUserPreferences: () => {},
  updateNotificationPreferences: () => {},
  updateUsername: () => {},
  updateAutoRefineDetails: () => {},
  updatePhotoURL: () => {},
  updateAnalyticsOptOut: () => {},
  updateShareGiftsGiven: () => {},
  beginSignUp: () => {},
  finishSignUp: async () => {},
  isRecoveringPassword: false,
  setNewPassword: async () => {},
  cancelPasswordRecovery: async () => {},
  deleteAccount: async () => {},
});

/**
 * Provides authentication state to the component tree.
 *
 * Should be mounted once, near the root of the app (see App.tsx), so every
 * screen can read auth state via `useAuth()` below.
 *
 * @param children - subtree that gets access to the auth context.
 *
 * Lifecycle:
 * - On mount, does two things in parallel: (1) reads whatever session is
 *   currently persisted (`supabase.auth.getSession()`) so the app doesn't
 *   flash a logged-out state while Supabase restores a saved session, and
 *   (2) subscribes to `onAuthStateChange` for all future auth events.
 * - When the signed-in user changes (initial load or a later auth event),
 *   `loadProfile` fetches/creates the matching profile row. Events for the
 *   same user (token refresh) only update `session`.
 * - On unmount, the auth listener subscription is torn down to avoid
 *   calling `setState` on an unmounted provider and to avoid leaking a
 *   duplicate listener if the provider were ever remounted.
 */
export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const identifiedUserId = useRef<string | null>(null);
  const hasResolvedAuthState = useRef(false);
  // User whose profile is loaded or loading. Auth events for the same user
  // (hourly TOKEN_REFRESHED, USER_UPDATED, the INITIAL_SESSION that
  // duplicates getSession) must not reload it: that flips `loading`, and
  // RootNavigator then unmounts every screen and loses the user's place.
  const profileUid = useRef<string | null>(null);
  const [isRecoveringPassword, setIsRecoveringPassword] = useState(false);
  // Tells the auth listener (registered once on mount, so it can't read
  // state) not to treat a session as a sign-in. Set *before* a recovery
  // session is created, because Supabase emits its auth event from inside
  // that call; `isRecoveringPassword` is set only once it has succeeded, so
  // a rejected link doesn't flash the new-password screen.
  const recoveringRef = useRef(false);
  const handledLinks = useRef(new Set<string>());
  // True from beginSignUp until finishSignUp has the saved profile.
  const signingUpRef = useRef(false);
  // Counts profile reads: a read that finishes after a newer one started is
  // stale (mid-sign-up, the one started by the sign-in event can return the
  // blank row after the full profile was saved) and is ignored.
  const profileReadSeq = useRef(0);

  /** Sets the recovery flag in both the ref (for listeners) and state (for rendering). */
  const setRecovering = (value: boolean) => {
    recoveringRef.current = value;
    setIsRecoveringPassword(value);
  };

  /** Runs `start` (which creates a recovery session) as a recovery. */
  const beginRecovery = async (start: () => Promise<void>) => {
    recoveringRef.current = true;
    try {
      await start();
    } catch (error) {
      recoveringRef.current = false;
      throw error;
    }
    setRecovering(true);
  };

  useEffect(() => {
    // Identity is established once when the auth state gains a user. Only the
    // account id goes to analytics/crash reports: no email or name (some
    // users are minors).
    const syncPostHogIdentity = (nextSession: Session | null) => {
      if (!nextSession) {
        // Clear a persisted identity when the app opens without a session and
        // whenever the current session ends, so a subsequent user is anonymous.
        if (!hasResolvedAuthState.current || identifiedUserId.current) {
          posthog?.reset();
        }
        Sentry.setUser(null);
        identifiedUserId.current = null;
        hasResolvedAuthState.current = true;
        return;
      }

      const { user: authUser } = nextSession;
      if (identifiedUserId.current === authUser.id) {
        hasResolvedAuthState.current = true;
        return;
      }

      // Account switching without an intervening signed-out state must not
      // retain the preceding user's analytics identity.
      if (identifiedUserId.current) {
        posthog?.reset();
      }

      posthog?.identify(authUser.id);
      Sentry.setUser({ id: authUser.id });
      identifiedUserId.current = authUser.id;
      hasResolvedAuthState.current = true;
    };

    // Load initial session
    supabase.auth.getSession().then(({ data: { session } }) => {
      syncPostHogIdentity(session);
      setSession(session);
      if (!session || recoveringRef.current) setLoading(false);
      else if (session.user.id !== profileUid.current) {
        loadProfile(session.user.id, session.user.email ?? '');
      }
    });

    // Listen for auth changes. This single listener covers sign-in,
    // sign-out, and silent token refresh, so `user`/`session` stay in
    // sync with Supabase Auth without any screen having to poll or
    // manually re-check auth state.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      syncPostHogIdentity(session);
      setSession(session);
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      if (session) {
        // A recovery session is not a sign-in yet: leave the profile unloaded
        // (and `loading` false, so the reset screen stays mounted) until
        // `setNewPassword` succeeds. Covers PASSWORD_RECOVERY, USER_UPDATED
        // and any token refresh during recovery.
        if (recoveringRef.current) return;
        // Token refreshes keep the same user; reloading would swap the whole app for a spinner.
        if (session.user.id !== profileUid.current) {
          loadProfile(session.user.id, session.user.email ?? '');
        }
      } else {
        profileUid.current = null;
        setRecovering(false);
        setUser(null);
        Sentry.setUser(null);
        setLoading(false);
      }
    });

    // Password-reset links open the app (cold start or while running).
    const handleUrl = (url: string | null) => {
      if (!url || handledLinks.current.has(url)) return;
      const link = parseResetLink(url);
      if (!link) return;
      handledLinks.current.add(url);
      // Web: the tokens are in the address bar; take them out once read.
      clearResetLinkFromAddressBar();
      if (link.kind === 'error') {
        Alert.alert('Reset Link Not Valid', link.message);
        return;
      }
      beginRecovery(() => AuthService.startRecoveryFromLink(link.accessToken, link.refreshToken))
        .catch((error) => {
          CrashLogger.error(error, 'AuthProvider.handleResetLink');
          Alert.alert(
            'Reset Link Not Valid',
            'This reset link could not be used. Request a new one from the login screen.',
          );
        });
    };
    Linking.getInitialURL()
      .then(handleUrl)
      .catch((error) => CrashLogger.error(error, 'AuthProvider.getInitialURL'));
    const linkSubscription = Linking.addEventListener('url', ({ url }) => handleUrl(url));

    // Cleanup: unsubscribe the auth listener on unmount so we don't leak
    // it (and don't set state on an unmounted provider) if the provider
    // is ever torn down and re-created.
    return () => {
      subscription.unsubscribe();
      linkSubscription.remove();
    };
  }, []);

  /**
   * Fetches the app-level profile row for a just-authenticated Supabase
   * user, auto-provisioning a default one if this is the user's first
   * time being seen (sign-up, or a session that predates profile
   * creation). Called from both the initial session check and every
   * subsequent auth-state-change event, so it's factored out rather than
   * duplicated inline.
   */
  const loadProfile = async (uid: string, email: string) => {
    profileUid.current = uid;
    const seq = ++profileReadSeq.current;
    setLoading(true);
    try {
      let profile = await UserService.getUserProfile(uid);
      if (seq !== profileReadSeq.current) return;
      if (!profile) {
        profile = createDefaultUser(uid, email);
        await UserService.createUserProfile(profile);
      }
      setUser(profile);
    } catch (error) {
      CrashLogger.error(error, 'AuthProvider.loadProfile');
      profileUid.current = null; // let the next auth event retry
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  // Tracking follows the loaded profile: on for an account that may be
  // tracked, off for under-13s, people who turned it off, and once signed
  // out. Skipped while loading, so the launch doesn't switch it off before
  // the saved session's profile is back, and mid-sign-up (see beginSignUp).
  useEffect(() => {
    if (loading || signingUpRef.current) return;
    AnalyticsConsent.apply(user);
  }, [user, loading]);

  const beginSignUp = () => {
    signingUpRef.current = true;
    AnalyticsConsent.pause();
  };

  const finishSignUp = async () => {
    const seq = ++profileReadSeq.current;
    try {
      const { data } = await supabase.auth.getSession();
      const uid = data.session?.user.id;
      if (!uid) {
        // No session (sign-up failed, or the email must be confirmed first):
        // the profile is applied when they sign in.
        signingUpRef.current = false;
        return;
      }
      const profile = await UserService.getUserProfile(uid);
      if (!profile || seq !== profileReadSeq.current) return;
      signingUpRef.current = false;
      setUser(profile);
      AnalyticsConsent.apply(profile);
    } catch (error) {
      // Tracking stays off for this session rather than guess the age.
      CrashLogger.error(error, 'AuthProvider.finishSignUp');
    }
  };

  // Signs out of Supabase Auth. Intentionally does not clear `user`/
  // `session` itself - the `onAuthStateChange` listener above receives
  // the resulting sign-out event and clears local state there, so there
  // is a single code path that reacts to "no session" regardless of
  // whether it was triggered by this call or by an external event (e.g.
  // token invalidated, signed out in another tab).
  const logout = async () => {
    // Recorded first: signing out resets the analytics identity.
    AnalyticsConsent.capture('logged_out');
    // Stop pushes to this phone first: removing the token needs the session.
    await PushNotificationService.unregister();
    await supabase.auth.signOut();
  };

  /** Saves the new password, ends recovery and loads the profile (signs in). */
  const setNewPassword = async (password: string) => {
    await AuthService.updatePassword(password);
    AnalyticsConsent.capture('password_reset_completed');
    setRecovering(false);
    const { data } = await supabase.auth.getSession();
    const current = data.session;
    if (current) loadProfile(current.user.id, current.user.email ?? '');
  };

  /** Abandons password recovery and signs the recovery session out locally. */
  const cancelPasswordRecovery = async () => {
    if (!recoveringRef.current) return;
    AnalyticsConsent.capture('password_reset_cancelled');
    // Local sign-out needs no network, so the recovery session can't be left
    // behind on the device. The SIGNED_OUT event also clears the flag.
    // Like logout, first stop pushes to this phone for an account that was
    // already signed in here.
    await PushNotificationService.unregister();
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch (error) {
      CrashLogger.error(error, 'AuthProvider.cancelPasswordRecovery');
    }
    setRecovering(false);
  };

  /**
   * Deletes the account. Push notifications are stopped first (removing the
   * token needs the session); the account's session is then cleared locally,
   * as the server no longer knows it.
   * @throws {Error} With a user-facing message if the account was not deleted.
   */
  const deleteAccount = async () => {
    await PushNotificationService.unregister();
    await AuthService.deleteAccount();
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch (error) {
      CrashLogger.error(error, 'AuthProvider.deleteAccount.signOut');
    }
  };

  /** Updates the in-memory profile after favourite stores were saved. */
  const updateUserPreferences = (retailers: string[]) => {
    setUser((prev) => (prev ? { ...prev, preferredRetailers: retailers } : null));
  };

  /** Updates the in-memory profile after notification preferences were saved. */
  const updateNotificationPreferences = (notificationPreferences: NotificationPreferences) => {
    setUser((prev) => (prev ? { ...prev, notificationPreferences } : null));
  };

  /** Updates the in-memory profile after the "refine every time" setting was saved. */
  const updateAutoRefineDetails = (autoRefineDetails: boolean) => {
    setUser((prev) => (prev ? { ...prev, autoRefineDetails } : null));
  };

  /** Updates the in-memory profile after the username was saved. */
  const updateUsername = (username: string) => {
    setUser((prev) => (prev ? { ...prev, displayName: username } : null));
  };

  /** Updates the in-memory profile after the profile photo was set or removed. */
  const updatePhotoURL = (photoURL: string | null) => {
    setUser((prev) => (prev ? { ...prev, photoURL } : null));
  };

  /** Updates the in-memory profile after "Share usage data" was saved; tracking follows. */
  const updateAnalyticsOptOut = (analyticsOptOut: boolean) => {
    setUser((prev) => (prev ? { ...prev, analyticsOptOut } : null));
  };

  /** Updates the in-memory profile after "Always tell people what I gave" was saved. */
  const updateShareGiftsGiven = (shareGiftsGiven: boolean) => {
    setUser((prev) => (prev ? { ...prev, shareGiftsGiven } : null));
  };

  return React.createElement(
    AuthContext.Provider,
    {
      value: {
        user, session, loading, logout,
        updateUserPreferences, updateNotificationPreferences, updateUsername, updateAutoRefineDetails,
        updatePhotoURL, updateAnalyticsOptOut, updateShareGiftsGiven, beginSignUp, finishSignUp,
        isRecoveringPassword, setNewPassword, cancelPasswordRecovery, deleteAccount,
      },
    },
    children
  );
};

/**
 * Consumer hook for auth state. Returns `{ user, session, loading, logout }`
 * from the nearest `AuthProvider`.
 *
 * @returns
 * - `user` - the app-level profile (`profiles` row), or `null` if not
 *   loaded/authenticated yet.
 * - `session` - the raw Supabase session, or `null` if signed out.
 * - `loading` - true while the initial session/profile lookup (or a
 *   post-auth-event profile reload) is in flight.
 * - `logout` - signs the user out (see `AuthProvider.logout` above).
 *
 * Note: `AuthContext` is created with a non-null default value (all
 * fields defaulted, `loading: true`), so the `!context` guard below can
 * never actually be true in practice — `useContext` only returns
 * `undefined` for a context created without a default. It's left in as a
 * defensive/documentation-style check for "used outside a provider".
 */
export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};
