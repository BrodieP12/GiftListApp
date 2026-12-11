import { Share } from 'react-native';
import { ShareService, buildListShareMessage } from './ShareService';
import { TESTER_INVITE_URL } from '../constants/share';

jest.mock('../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
jest.mock('./LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));

const { posthog } = jest.requireMock('../config/posthog');
const { CrashLogger } = jest.requireMock('./LoggingService');

describe('buildListShareMessage', () => {
  it('includes the list title, code and tester invite link', () => {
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

  it('uses the configured tester link by default', () => {
    expect(buildListShareMessage('ABC1234')).toContain(TESTER_INVITE_URL);
    expect(TESTER_INVITE_URL).toMatch(/^https:\/\//);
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
    expect((content as { message: string }).message).toContain(TESTER_INVITE_URL);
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
