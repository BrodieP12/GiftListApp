import { Share } from 'react-native';
import { ShareService, buildListShareMessage, sharerNameFor } from './ShareService';
import { APP_WEBSITE_URL } from '../constants/share';

jest.mock('../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
jest.mock('./LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));

const { posthog } = jest.requireMock('../config/posthog');
const { CrashLogger } = jest.requireMock('./LoggingService');

describe('buildListShareMessage', () => {
  it('includes the list title, code and website link', () => {
    const msg = buildListShareMessage('ABC1234', 'Christmas 2026', 'https://example.test/invite');
    expect(msg).toContain('"Christmas 2026"');
    expect(msg).toContain('List code: ABC1234');
    expect(msg).toContain('Join List');
    expect(msg).toContain('https://example.test/invite');
  });

  it('leaves the title out when there is none', () => {
    const msg = buildListShareMessage('ABC1234', '  ');
    expect(msg.split('\n')[0]).toBe('🎁 Join my gift list on GiftList!');
  });

  it('names the person sharing when known', () => {
    const msg = buildListShareMessage('ABC1234', 'Christmas', 'https://x.test', 'Sam');
    expect(msg.split('\n')[0]).toBe('🎁 Sam invited you to their gift list "Christmas" on GiftList!');
  });

  it('links to the GiftList website by default', () => {
    expect(buildListShareMessage('ABC1234')).toContain(APP_WEBSITE_URL);
    expect(APP_WEBSITE_URL).toMatch(/^https:\/\//);
  });

  it('sends people without the app to the website, not the Play tester page', () => {
    const msg = buildListShareMessage('ABC1234');
    expect(msg).toContain("Don't have the app yet? Get it here:\nhttps://gifttrack.app");
    expect(msg).not.toContain('play.google.com');
    expect(msg).not.toMatch(/tester/i);
  });
});

describe('buildListShareMessage with an invite link', () => {
  it('leads with the tappable link and keeps the code as a fallback', () => {
    const msg = buildListShareMessage('ABC1234', 'Birthday', 'https://x.test', 'Sam', 'https://gifttrack.app/list/ABC1234');
    expect(msg).toContain('Tap to open it: https://gifttrack.app/list/ABC1234');
    expect(msg).toContain('enter the code: ABC1234');
    expect(msg).not.toContain('List code:');
    expect(msg.indexOf('gifttrack.app')).toBeLessThan(msg.indexOf('https://x.test'));
  });
});

describe('ShareService.shareList', () => {
  beforeEach(() => jest.clearAllMocks());

  it('opens the share sheet with the message and reports a share', async () => {
    const spy = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: Share.sharedAction, activityType: 'com.whatsapp' });

    await expect(
      ShareService.shareList({ shareCode: 'ABC1234', listTitle: 'Birthday', source: 'list_edit' }),
    ).resolves.toBe(true);

    const [content] = spy.mock.calls[0];
    expect((content as { message: string }).message).toContain('ABC1234');
    expect((content as { message: string }).message).toContain(APP_WEBSITE_URL);
    expect(posthog.capture).toHaveBeenCalledWith('list_shared_external', {
      source: 'list_edit',
      activity_type: 'com.whatsapp',
    });
  });

  it('returns false when the sheet is dismissed', async () => {
    jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.dismissedAction });
    await expect(ShareService.shareList({ shareCode: 'X', source: 'list_created' })).resolves.toBe(false);
    expect(posthog.capture).toHaveBeenCalledWith('list_share_dismissed', {
      source: 'list_created',
      activity_type: null,
    });
  });

  it('logs and returns false when sharing fails', async () => {
    jest.spyOn(Share, 'share').mockRejectedValue(new Error('boom'));
    await expect(ShareService.shareList({ shareCode: 'X', source: 'list_edit' })).resolves.toBe(false);
    expect(CrashLogger.error).toHaveBeenCalled();
  });
});

describe('sharerNameFor', () => {
  it('prefers the first name, then the username', () => {
    expect(sharerNameFor({ givenName: 'Sam', displayName: 'sammy' })).toBe('Sam');
    expect(sharerNameFor({ givenName: ' ', displayName: 'sammy' })).toBe('sammy');
    expect(sharerNameFor({ givenName: '', displayName: '' })).toBeUndefined();
    expect(sharerNameFor(null)).toBeUndefined();
  });
});
