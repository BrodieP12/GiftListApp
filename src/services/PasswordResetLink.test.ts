import { parseResetLink, passwordResetRedirectUrl, PASSWORD_RESET_REDIRECT_URL } from './PasswordResetLink';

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

describe('password reset links in the web version', () => {
  const site = 'https://app.example.com';
  const tokens = '#access_token=abc&refresh_token=def&type=recovery';

  it("sends the email back to the site's reset page, and phones to the app", () => {
    expect(passwordResetRedirectUrl(site)).toBe('https://app.example.com/reset-password');
    expect(passwordResetRedirectUrl(undefined)).toBe(PASSWORD_RESET_REDIRECT_URL);
  });

  it("reads a link opened on the site's reset page", () => {
    expect(parseResetLink(`${site}/reset-password${tokens}`, site)).toEqual({
      kind: 'recovery',
      accessToken: 'abc',
      refreshToken: 'def',
    });
  });

  it('ignores other pages and other sites', () => {
    expect(parseResetLink(`${site}/list/ABC${tokens}`, site)).toBeNull();
    expect(parseResetLink(`https://evil.example/reset-password${tokens}`, site)).toBeNull();
  });

  it("doesn't take web addresses on phones", () => {
    expect(parseResetLink(`${site}/reset-password${tokens}`, undefined)).toBeNull();
  });
});
