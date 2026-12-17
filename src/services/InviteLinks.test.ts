import { parseInviteLink, buildInviteLink, buildAppInviteLink } from './InviteLinks';

jest.mock('../config/posthog', () => ({ posthog: { capture: jest.fn() } }));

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

  it('ignores other links and malformed codes', () => {
    expect(parseInviteLink('giftlistapp://reset-password#access_token=x')).toBeNull();
    expect(parseInviteLink('giftlistapp://list/ABC')).toBeNull();
    expect(parseInviteLink('giftlistapp://list/ABC-1234')).toBeNull();
    expect(parseInviteLink(null)).toBeNull();
  });
});

describe('building links', () => {
  it('makes https links only once a host is set up', () => {
    expect(buildInviteLink('abc1234', 'giftlist.example')).toBe('https://giftlist.example/list/ABC1234');
    expect(buildInviteLink('abc1234', null)).toBeNull();
  });

  it('makes app-scheme links that parse back', () => {
    expect(parseInviteLink(buildAppInviteLink('abc1234'))).toBe('ABC1234');
  });
});
