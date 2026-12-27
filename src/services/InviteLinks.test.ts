import { parseInviteLink, buildInviteLink, buildAppInviteLink, buildAndroidAppLink, inviteLinksEnabled } from './InviteLinks';

const mockIsFeatureEnabled = jest.fn();
jest.mock('../config/posthog', () => ({
  posthog: { capture: jest.fn(), isFeatureEnabled: (key: string) => mockIsFeatureEnabled(key) },
}));

describe('parseInviteLink', () => {
  it('reads app-scheme links, in any case', () => {
    expect(parseInviteLink('giftlistapp://list/abc1234')).toBe('ABC1234');
    expect(parseInviteLink('giftlistapp://join/ABC1234?from=qr')).toBe('ABC1234');
  });

  it('reads https links only for the configured host', () => {
    expect(parseInviteLink('https://giftlist.example/list/ABC1234', 'giftlist.example')).toBe('ABC1234');
    expect(parseInviteLink('https://giftlist.example/list/ABC1234', null)).toBeNull();
    expect(parseInviteLink('https://evil.example/list/ABC1234', 'giftlist.example')).toBeNull();
    expect(parseInviteLink('https://giftlistXexample/list/ABC1234', 'giftlist.example')).toBeNull();
  });

  it('reads a list’s own address, but not the site’s other pages', () => {
    const host = 'giftlist.example';
    expect(parseInviteLink('https://giftlist.example/ABC1234', host)).toBe('ABC1234');
    expect(parseInviteLink('https://giftlist.example/ABC1234/?utm=x', host)).toBe('ABC1234');
    expect(parseInviteLink(buildInviteLink('abc1234', host), host)).toBe('ABC1234');
    expect(parseInviteLink('https://giftlist.example/account', host)).toBeNull();
    expect(parseInviteLink('https://giftlist.example/friends', host)).toBeNull();
    expect(parseInviteLink('https://giftlist.example/ABC1234/edit', host)).toBeNull();
    expect(parseInviteLink('https://evil.example/ABC1234', host)).toBeNull();
    expect(parseInviteLink('https://giftlist.example/ABC1234', null)).toBeNull();
  });

  it('ignores other links and malformed codes', () => {
    expect(parseInviteLink('giftlistapp://reset-password#access_token=x')).toBeNull();
    expect(parseInviteLink('giftlistapp://list/ABC')).toBeNull();
    expect(parseInviteLink('giftlistapp://list/ABC-1234')).toBeNull();
    expect(parseInviteLink(null)).toBeNull();
  });
});

describe('building links', () => {
  it('makes https links only once a host is set up', () => {
    expect(buildInviteLink('abc1234', 'giftlist.example')).toBe('https://giftlist.example/ABC1234');
    expect(buildInviteLink('abc1234', null)).toBeNull();
  });

  it('makes app-scheme links that parse back', () => {
    expect(parseInviteLink(buildAppInviteLink('abc1234'))).toBe('ABC1234');
  });
});

it('makes an Android link that opens the app, or a page without it', () => {
  expect(buildAndroidAppLink('abc1234', 'https://gifttrack.app')).toBe(
    'intent://list/ABC1234#Intent;scheme=giftlistapp;package=com.brodiepasker.giftlistapp;' +
      'S.browser_fallback_url=https%3A%2F%2Fgifttrack.app;end',
  );
});

describe('inviteLinksEnabled', () => {
  it('follows the invite-links flag, off until PostHog says on', () => {
    mockIsFeatureEnabled.mockReturnValue(undefined);
    expect(inviteLinksEnabled()).toBe(false);
    mockIsFeatureEnabled.mockReturnValue(true);
    expect(inviteLinksEnabled()).toBe(true);
    expect(mockIsFeatureEnabled).toHaveBeenCalledWith('invite-links');
  });
});
