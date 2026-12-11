import { parseResetLink, PASSWORD_RESET_REDIRECT_URL } from './PasswordResetLink';

describe('parseResetLink', () => {
  test('reads the session tokens Supabase puts in the fragment', () => {
    const url =
      `${PASSWORD_RESET_REDIRECT_URL}#access_token=abc.def&expires_at=1&expires_in=3600` +
      '&refresh_token=r3fr35h&token_type=bearer&type=recovery';
    expect(parseResetLink(url)).toEqual({
      kind: 'recovery',
      accessToken: 'abc.def',
      refreshToken: 'r3fr35h',
    });
  });

  test('explains an expired or already used link', () => {
    const url =
      `${PASSWORD_RESET_REDIRECT_URL}#error=access_denied&error_code=otp_expired` +
      '&error_description=Email+link+is+invalid+or+has+expired';
    const result = parseResetLink(url);
    expect(result).toEqual({ kind: 'error', message: expect.stringMatching(/expired/) });
  });

  test('also reads errors from the query string', () => {
    const result = parseResetLink(`${PASSWORD_RESET_REDIRECT_URL}/?error=server_error&error_description=Oops%21`);
    expect(result).toEqual({ kind: 'error', message: 'Oops!' });
  });

  test('ignores links that are not password resets', () => {
    expect(parseResetLink('giftlistapp://lists/123')).toBeNull();
    expect(parseResetLink('https://example.com/reset-password#access_token=a&refresh_token=b&type=recovery')).toBeNull();
  });

  test('rejects a reset link without usable tokens', () => {
    expect(parseResetLink(`${PASSWORD_RESET_REDIRECT_URL}#access_token=a&type=signup`)).toEqual({
      kind: 'error',
      message: expect.any(String),
    });
  });
});
