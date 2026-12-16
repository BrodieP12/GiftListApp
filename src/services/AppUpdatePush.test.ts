import { openFromUpdatePush, playStoreUrl } from './AppUpdatePush';
import { OtaUpdateService } from './OtaUpdateService';
import { UpdateService } from './UpdateService';

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { android: { package: 'com.brodiepasker.giftlistapp' } } },
}));
jest.mock('./OtaUpdateService', () => ({ OtaUpdateService: { updateNow: jest.fn() } }));
jest.mock('./UpdateService', () => ({ UpdateService: { openUpdate: jest.fn() } }));

describe('openFromUpdatePush', () => {
  beforeEach(() => jest.clearAllMocks());

  it('installs an over-the-air update straight away', async () => {
    await openFromUpdatePush({ eventType: 'app_update', updateKind: 'ota' });
    expect(OtaUpdateService.updateNow).toHaveBeenCalled();
    expect(UpdateService.openUpdate).not.toHaveBeenCalled();
  });

  it('opens the Play listing for a store release', async () => {
    await openFromUpdatePush({ eventType: 'app_update', updateKind: 'store' });
    expect(UpdateService.openUpdate).toHaveBeenCalledWith(
      'https://play.google.com/store/apps/details?id=com.brodiepasker.giftlistapp'
    );
    expect(OtaUpdateService.updateNow).not.toHaveBeenCalled();
  });

  it('ignores pushes it does not understand', async () => {
    await openFromUpdatePush({ eventType: 'app_update' });
    await openFromUpdatePush(undefined);
    expect(OtaUpdateService.updateNow).not.toHaveBeenCalled();
    expect(UpdateService.openUpdate).not.toHaveBeenCalled();
  });

  it('builds the listing link from the package name', () => {
    expect(playStoreUrl()).toBe('https://play.google.com/store/apps/details?id=com.brodiepasker.giftlistapp');
  });
});
