/**
 * GoogleSignInService.ts
 *
 * Groundwork for "Continue with Google" (#178). The native Google Sign-In
 * module is in the app from 1.0.21, so the button can ship later as an
 * over-the-air update. Nothing calls this yet, and it stays unavailable
 * until all of these are done:
 *
 * 1. Google Cloud console: an OAuth client of type "Web application" (its ID
 *    is `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`) and one of type "Android" for
 *    package com.brodiepasker.giftlistapp with the SHA-1 of the Play app
 *    signing key (and of the upload/dev keys for test builds).
 * 2. Supabase: Authentication › Providers › Google on, with the web client
 *    ID and secret.
 * 3. A first Google sign-in has no GiftList profile yet: the app must
 *    collect what CreateProfile does (username, date of birth for the
 *    under-13 rules) before using the account. Not built yet.
 * 4. The `google-sign-in` PostHog flag on.
 *
 * The flow: Google's native account picker gives an ID token, which
 * Supabase exchanges for a session (`signInWithIdToken`).
 */
import {
  GoogleSignin,
  isErrorWithCode,
  isSuccessResponse,
  statusCodes,
} from '@react-native-google-signin/google-signin';
import { supabase } from '../api/supabase';

/** The web OAuth client ID, set in the EAS environment; unset means not set up. */
export const googleWebClientId = (): string | null =>
  process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() || null;

/** How a Google sign-in ended. */
export type GoogleSignInResult = 'signed-in' | 'cancelled';

let configured = false;

export const GoogleSignInService = {
  /** Whether Google sign-in is set up in this build (see the file comment). */
  isConfigured(): boolean {
    return googleWebClientId() !== null;
  },

  /**
   * Shows Google's account picker and signs in to GiftList with the chosen
   * account. Resolves 'cancelled' if the user backs out; throws an Error
   * with a message to show for anything else.
   */
  async signIn(): Promise<GoogleSignInResult> {
    const webClientId = googleWebClientId();
    if (!webClientId) throw new Error('Google sign-in isn’t available yet.');
    if (!configured) {
      GoogleSignin.configure({ webClientId });
      configured = true;
    }
    try {
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      const response = await GoogleSignin.signIn();
      if (!isSuccessResponse(response)) return 'cancelled';
      const idToken = response.data.idToken;
      if (!idToken) throw new Error('Google didn’t return a sign-in token. Please try again.');
      const { error } = await supabase.auth.signInWithIdToken({ provider: 'google', token: idToken });
      if (error) throw new Error('Could not sign in with Google. Please try again.');
      return 'signed-in';
    } catch (error) {
      if (isErrorWithCode(error)) {
        if (error.code === statusCodes.IN_PROGRESS) return 'cancelled';
        if (error.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
          throw new Error('Google Play services is needed to sign in with Google.');
        }
      }
      throw error instanceof Error ? error : new Error('Could not sign in with Google.');
    }
  },

  /** Signs out of Google too, so the picker shows next time. Best effort. */
  async signOut(): Promise<void> {
    if (!configured) return;
    try {
      await GoogleSignin.signOut();
    } catch {
      // Not signed in with Google: nothing to do.
    }
  },
};
