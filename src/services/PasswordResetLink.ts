/**
 * Password-reset links.
 *
 * The reset email's link goes to Supabase, which checks it and then
 * redirects to the app at {@link passwordResetRedirectUrl}: on phones
 * {@link PASSWORD_RESET_REDIRECT_URL} (the `giftlistapp` scheme is
 * registered in app.json), and in the web version the site's own
 * `/reset-password` page, since a browser can't open `giftlistapp://`.
 * Supabase puts the result in the URL fragment:
 *
 * - success: `#access_token=…&refresh_token=…&type=recovery&…`
 * - failure: `#error=access_denied&error_code=otp_expired&error_description=…`
 *
 * Each URL must be listed under Authentication → URL Configuration →
 * Redirect URLs in the Supabase dashboard (for the web, e.g.
 * `https://<web address>/reset-password`), or Supabase ignores it and
 * redirects to the Site URL instead.
 */
import { Platform } from 'react-native';

/** Where reset links send the phone app. */
export const PASSWORD_RESET_REDIRECT_URL = 'giftlistapp://reset-password';

/** The web version's page for reset links, on whatever address it is served from. */
export const WEB_RESET_PATH = '/reset-password';

/** The web version's own address (`https://host`), or undefined on phones. */
export const currentWebOrigin = (): string | undefined =>
  Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : undefined;

/**
 * Where the reset email should send the user back to: the app's own scheme
 * on phones, or this site's `/reset-password` page in the web version.
 */
export const passwordResetRedirectUrl = (webOrigin: string | undefined = currentWebOrigin()): string =>
  webOrigin ? `${webOrigin}${WEB_RESET_PATH}` : PASSWORD_RESET_REDIRECT_URL;

/**
 * In the web version, takes an opened reset link's tokens out of the
 * address bar (leaving the sign-in page), so they aren't kept in the
 * browser's history and a reload doesn't try the used link again. Does
 * nothing on phones.
 */
export const clearResetLinkFromAddressBar = (): void => {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  window.history.replaceState(null, '', '/login');
};

/** What an opened password-reset link contains: tokens to recover, or an error to show. */
export type ResetLink =
  | { kind: 'recovery'; accessToken: string; refreshToken: string }
  | { kind: 'error'; message: string };

/** Reads `a=1&b=2` pairs from both the query string and the fragment. */
function readParams(url: string): Record<string, string> {
  const params: Record<string, string> = {};
  const parts = url.split('#');
  const query = parts[0].includes('?') ? parts[0].slice(parts[0].indexOf('?') + 1) : '';
  const fragment = parts.slice(1).join('#');
  for (const section of [query, fragment]) {
    for (const pair of section.split('&')) {
      if (!pair) continue;
      const eq = pair.indexOf('=');
      const key = eq === -1 ? pair : pair.slice(0, eq);
      const value = eq === -1 ? '' : pair.slice(eq + 1);
      try {
        params[decodeURIComponent(key)] = decodeURIComponent(value.replace(/\+/g, ' '));
      } catch {
        // Malformed escape: ignore this pair rather than the whole link.
      }
    }
  }
  return params;
}

/**
 * Returns what a URL opened in the app says about a password reset, or null
 * if it isn't a password-reset link. In the web version (`webOrigin` set)
 * the site's own `/reset-password` page counts too; a page on any other
 * site never does.
 */
export function parseResetLink(url: string, webOrigin: string | undefined = currentWebOrigin()): ResetLink | null {
  const base = url.split(/[?#]/)[0].replace(/\/+$/, '').toLowerCase();
  const webBase = webOrigin ? `${webOrigin}${WEB_RESET_PATH}`.toLowerCase() : null;
  if (base !== PASSWORD_RESET_REDIRECT_URL && base !== webBase) return null;

  const params = readParams(url);
  if (params.error || params.error_code) {
    const expired = params.error_code === 'otp_expired' || /expired|invalid/i.test(params.error_description ?? '');
    return {
      kind: 'error',
      message: expired
        ? 'This reset link has expired or has already been used. Request a new one from the login screen.'
        : params.error_description || 'This reset link could not be used. Request a new one from the login screen.',
    };
  }
  if (params.type === 'recovery' && params.access_token && params.refresh_token) {
    return { kind: 'recovery', accessToken: params.access_token, refreshToken: params.refresh_token };
  }
  return {
    kind: 'error',
    message: 'This reset link could not be used. Request a new one from the login screen.',
  };
}
