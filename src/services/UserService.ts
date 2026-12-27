import { supabase } from '../api/supabase';
import { User, UserProfile } from '../types/models';
import { NotificationPreferences } from '../types/notifications';
import { mergeNotificationPreferences } from '../constants/notifications';
import { mapRowToProfile } from './mappers';

/**
 * UserService
 * -----------
 * Manages user *profile* data stored in `public.profiles` (display name,
 * avatar, birthday, premium status, minor-protection and legal-acceptance
 * flags) as distinct from authentication, which is handled by
 * AuthService/Supabase Auth. A `profiles` row is auto-created with just
 * `id`/`email` by a DB trigger (`handle_new_user`) whenever a new
 * `auth.users` row is inserted; `createUserProfile` is used to fill in the
 * rest (and to update it later).
 *
 * RLS on `profiles`: a user can only INSERT/UPDATE their own row
 * (`auth.uid() = id`), and the `protect_profile_flags` trigger keeps
 * `is_premium`, `email` and minor protection out of their control
 * (migration 010). Other users' profiles are read only through the
 * `get_public_profiles` / `find_profile` RPCs, which return public fields of
 * people the caller is connected to. (A legacy policy still lets signed-in
 * users read the table directly until supabase/later/009 is applied.)
 */

/**
 * Builds a blank `User` object with sensible defaults for a brand-new account, before the
 * user has filled in any profile details.
 *
 * @param uid - The new user's auth uid, used as `User.uid`.
 * @param email - The new user's email, used as `User.email`.
 * @returns A `User` with every optional field empty/false/null — name fields as `''`,
 *   `photoURL`/`birthday`/`createdAt` as `null`, `isPremium: false`, and both
 *   `minorProtection` and `legalAcceptance` sub-objects defaulted to "not a minor" /
 *   "nothing accepted yet". This is a purely local object; it does not write anything to the
 *   database — pass it to `createUserProfile` to persist it.
 */
export function createDefaultUser(uid: string, email: string): User {
  return {
    uid,
    email,
    displayName: '',
    givenName: '',
    familyName: '',
    photoURL: null,
    birthday: null,
    isPremium: false,
    createdAt: null,
    minorProtection: {
      isMinor: false,
      parentEmail: '',
    },
    legalAcceptance: {
      termsAccepted: false,
      privacyAccepted: false,
      acceptanceDate: null,
      isEUUser: false,
      gdprApplies: false,
      acceptedDataProcessing: false,
    },
  };
}

/** Format new usernames must have. Older names are kept as they are; the database only enforces uniqueness. */
const USERNAME_PATTERN = /^[a-z0-9_.]{3,30}$/;

/** Lowercases and strips spaces and a leading '@' from what the user typed. */
export function normalizeUsername(input: string): string {
  return input.trim().replace(/^@/, '').toLowerCase();
}

/** Returns an error message for a normalized username, or null if the format is valid. */
export function usernameFormatError(username: string): string | null {
  return USERNAME_PATTERN.test(username)
    ? null
    : 'Usernames are 3–30 characters: letters, numbers, "_" and "." only.';
}

const USERNAME_TAKEN = 'That username is already taken.';

/** Postgres error code for a unique-constraint violation. */
const UNIQUE_VIOLATION = '23505';

/**
 * Writes `changes` (snake_case columns) to the user's own profile row.
 * @throws {PostgrestError} On a database error.
 */
async function updateOwnProfile(uid: string, changes: Record<string, unknown>): Promise<void> {
  const { error } = await supabase.from('profiles').update(changes).eq('id', uid);
  if (error) throw error;
}

/** Profile data; see the file comment above. */
export const UserService = {
  /**
   * Creates or fully overwrites a user's profile row.
   *
   * @param user - The complete `User` object to persist; every camelCase field is mapped to
   *   its snake_case column (`displayName` -> `display_name`, `minorProtection.isMinor` ->
   *   `is_minor`, etc.). Nested optional objects (`minorProtection`, `legalAcceptance`) are
   *   read defensively with `?? false`/`?? null` fallbacks so a partially-populated `User`
   *   still produces valid non-undefined column values.
   *
   * Uses `.upsert()` keyed on `id` (the primary key, matching `auth.users.id`), so this is
   * safe to call both for the very first save (filling in the row the `handle_new_user`
   * trigger already created with just an id/email) and for subsequent profile edits.
   *
   * @throws {Error} `'That username is already taken.'` on a username clash.
   * @throws {PostgrestError} If the upsert is rejected by RLS (not the profile owner) or on
   *   any other DB error.
   */
  async createUserProfile(user: User): Promise<void> {
    const payload: Record<string, unknown> = {
      id: user.uid,
      email: user.email,
      display_name: user.displayName,
      given_name: user.givenName,
      family_name: user.familyName,
      photo_url: user.photoURL,
      birthday: user.birthday,
      is_premium: user.isPremium,
      is_minor: user.minorProtection?.isMinor ?? false,
      parent_email: user.minorProtection?.parentEmail ?? null,
      terms_accepted: user.legalAcceptance?.termsAccepted ?? false,
      privacy_accepted: user.legalAcceptance?.privacyAccepted ?? false,
      acceptance_date: user.legalAcceptance?.acceptanceDate ?? null,
      is_eu_user: user.legalAcceptance?.isEUUser ?? false,
      gdpr_applies: user.legalAcceptance?.gdprApplies ?? false,
      accepted_data_processing: user.legalAcceptance?.acceptedDataProcessing ?? false,
      preferred_retailers: user.preferredRetailers ?? null,
      notification_preferences: user.notificationPreferences ?? null,
    };

    const { error } = await supabase.from('profiles').upsert(payload);
    if (error) {
      if (error.code === UNIQUE_VIOLATION && error.message?.includes('display_name')) {
        throw new Error(USERNAME_TAKEN);
      }
      throw error;
    }
  },

  /**
   * Fetches a user's full profile (including private fields like legal-acceptance and
   * minor-protection flags — appropriate for loading your own profile, not someone else's).
   *
   * @param uid - The profile id (= auth uid) to fetch.
   * @returns The full `User`, or `null` if no profile row exists for that id.
   * @throws {PostgrestError} On any DB error other than "not found".
   */
  async getUserProfile(uid: string): Promise<User | null> {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', uid)
      .maybeSingle();

    if (error) throw error;
    return data ? mapRowToUser(data) : null;
  },

  /**
   * Finds a user by their exact @username or full email address, for the "add friend" flow.
   *
   * Case-insensitive exact match via the `find_profile` RPC. Other users' profile rows are
   * not readable directly (RLS), and an exact match means the search can't be used to list
   * users.
   *
   * @returns The matching `UserProfile` in a one-item array, or `[]`.
   * @throws {PostgrestError} On any DB error.
   */
  async searchUsers(query: string): Promise<UserProfile[]> {
    const { data, error } = await supabase.rpc('find_profile', { p_query: query });

    if (error) throw error;
    return (data ?? []).map(mapRowToProfile);
  },

  /** Whether a normalized username is free. Works before sign-up (no session needed). */
  async isUsernameAvailable(username: string): Promise<boolean> {
    const { data, error } = await supabase.rpc('is_username_available', { p_username: username });
    if (error) throw error;
    return data === true;
  },

  /**
   * Sets the signed-in user's @username (stored in `display_name`).
   *
   * @param username - Already normalized (see `normalizeUsername`).
   * @throws {Error} With a user-facing message if the format is invalid or the name is taken.
   */
  async updateUsername(uid: string, username: string): Promise<void> {
    const formatError = usernameFormatError(username);
    if (formatError) throw new Error(formatError);

    const { error } = await supabase.from('profiles').update({ display_name: username }).eq('id', uid);
    if (error) {
      throw new Error(error.code === UNIQUE_VIOLATION ? USERNAME_TAKEN : error.message);
    }
  },

  /**
   * Batch-fetches public profiles (id, email, names, photo) for a set of user ids, e.g. list
   * members or message senders.
   *
   * Goes through the `get_public_profiles` RPC, which only returns users the caller is
   * connected to (self, friend rows, shared lists, shared conversations). Other ids are
   * silently left out. Returns `[]` without a network call if `uids` is empty.
   * @throws {PostgrestError} On any DB error.
   */
  async getUserProfiles(uids: string[]): Promise<UserProfile[]> {
    if (!uids.length) return [];
    const { data, error } = await supabase.rpc('get_public_profiles', { p_ids: uids });

    if (error) throw error;
    return (data ?? []).map(mapRowToProfile);
  },

  /**
   * Saves the user's favourite stores, used to rank product-link searches.
   *
   * @param uid - The profile id (= auth uid) to update.
   * @param retailers - Retailer domains, e.g. ['amazon.com', 'target.com'].
   * @throws {PostgrestError} On a database error.
   */
  async updatePreferredRetailers(uid: string, retailers: string[]): Promise<void> {
    await updateOwnProfile(uid, { preferred_retailers: retailers });
  },

  /**
   * Saves whether link details are refined every time they are filled in,
   * on all of the user's lists (lists can override it).
   * @throws {PostgrestError} On a database error.
   */
  async updateAutoRefineDetails(uid: string, enabled: boolean): Promise<void> {
    await updateOwnProfile(uid, { auto_refine_details: enabled });
  },

  /**
   * Saves the "Share usage data" choice: `true` turns analytics off.
   * @throws {PostgrestError} On a database error.
   */
  async updateAnalyticsOptOut(uid: string, optOut: boolean): Promise<void> {
    await updateOwnProfile(uid, { analytics_opt_out: optOut });
  },

  /**
   * Saves "Always tell people what I gave" (migration 036).
   * @throws {PostgrestError} On a database error.
   */
  async updateShareGiftsGiven(uid: string, always: boolean): Promise<void> {
    await updateOwnProfile(uid, { share_gifts_given: always });
  },

  /**
   * Saves the user's notification preferences, filling in defaults for any
   * missing setting first.
   * @throws {PostgrestError} On a database error.
   */
  async updateNotificationPreferences(uid: string, preferences: NotificationPreferences): Promise<void> {
    await updateOwnProfile(uid, { notification_preferences: mergeNotificationPreferences(preferences) });
  },
};

/** Maps a raw `profiles` table row (snake_case) to the full camelCase `User` model, including private fields (legal acceptance, minor protection). Used for loading the current user's own profile. */
function mapRowToUser(row: any): User {
  return {
    uid: row.id,
    email: row.email ?? '',
    displayName: row.display_name ?? '',
    givenName: row.given_name ?? '',
    familyName: row.family_name ?? '',
    photoURL: row.photo_url ?? null,
    birthday: row.birthday ?? null,
    isPremium: row.is_premium ?? false,
    preferredRetailers: Array.isArray(row.preferred_retailers) ? row.preferred_retailers : undefined,
    autoRefineDetails: typeof row.auto_refine_details === 'boolean' ? row.auto_refine_details : null,
    analyticsOptOut: row.analytics_opt_out === true,
    shareGiftsGiven: row.share_gifts_given === true,
    notificationPreferences: row.notification_preferences
      ? mergeNotificationPreferences(row.notification_preferences)
      : undefined,
    createdAt: row.created_at ?? null,
    minorProtection: {
      isMinor: row.is_minor ?? false,
      parentEmail: row.parent_email ?? '',
    },
    legalAcceptance: {
      termsAccepted: row.terms_accepted ?? false,
      privacyAccepted: row.privacy_accepted ?? false,
      acceptanceDate: row.acceptance_date ?? null,
      isEUUser: row.is_eu_user ?? false,
      gdprApplies: row.gdpr_applies ?? false,
      acceptedDataProcessing: row.accepted_data_processing ?? false,
    },
  };
}
