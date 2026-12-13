/**
 * Password-reset links.
 *
 * The reset email's link goes to Supabase, which checks it and then
 * redirects to this app at {@link PASSWORD_RESET_REDIRECT_URL} (the
 * `giftlistapp` scheme is registered in app.json). Supabase puts the result
 * in the URL fragment:
 *
 * - success: `#access_token=…&refresh_token=…&type=recovery&…`
 * - failure: `#error=access_denied&error_code=otp_expired&error_description=…`
 *
 * This URL must be listed under Authentication → URL Configuration →
 * Redirect URLs in the Supabase dashboard, or Supabase ignores it and
 * redirects to the Site URL instead.
 */
export const PASSWORD_RESET_REDIRECT_URL = 'giftlistapp://reset-password';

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
 * if it isn't a password-reset link.
 */
export function parseResetLink(url: string): ResetLink | null {
  const base = url.split(/[?#]/)[0].replace(/\/+$/, '').toLowerCase();
  if (base !== PASSWORD_RESET_REDIRECT_URL) return null;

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
