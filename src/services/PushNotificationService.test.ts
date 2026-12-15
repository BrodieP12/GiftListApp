import * as Notifications from 'expo-notifications';

jest.mock('./LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../api/supabase', () => ({ supabase: { rpc: jest.fn() } }));
let mockIsDevice = true;
jest.mock('expo-device', () => ({
  get isDevice() {
    return mockIsDevice;
  },
}));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { version: '1.0.20', extra: { eas: { projectId: 'project-123' } } } },
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../api/supabase';
import { CrashLogger } from './LoggingService';

const rpc = supabase.rpc as jest.Mock;

// A fresh copy per test: the service remembers this device's token.
const loadService = (): typeof import('./PushNotificationService').PushNotificationService => {
  let service: any;
  jest.isolateModules(() => {
    service = require('./PushNotificationService').PushNotificationService;
  });
  return service;
};

describe('PushNotificationService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsDevice = true;
    rpc.mockResolvedValue({ error: null });
    (Notifications.getPermissionsAsync as jest.Mock).mockResolvedValue({ granted: true });
    (Notifications.getExpoPushTokenAsync as jest.Mock).mockResolvedValue({
      type: 'expo',
      data: 'ExponentPushToken[abc]',
    });
  });

  test('saves this device token for the signed-in user', async () => {
    const service = loadService();
    await expect(service.register()).resolves.toBe('ExponentPushToken[abc]');
    expect(Notifications.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: 'project-123' });
    expect(rpc).toHaveBeenCalledWith('register_push_token', {
      p_token: 'ExponentPushToken[abc]',
      p_platform: expect.any(String),
      p_app_version: '1.0.20',
    });
    expect(service.isRegistered()).toBe(true);
    expect(Notifications.addPushTokenListener).toHaveBeenCalledTimes(1);
  });

  test('does nothing without notification permission or on an emulator', async () => {
    (Notifications.getPermissionsAsync as jest.Mock).mockResolvedValue({ granted: false });
    const service = loadService();
    await expect(service.register()).resolves.toBeNull();

    (Notifications.getPermissionsAsync as jest.Mock).mockResolvedValue({ granted: true });
    mockIsDevice = false;
    await expect(service.register()).resolves.toBeNull();

    expect(rpc).not.toHaveBeenCalled();
    expect(service.isRegistered()).toBe(false);
  });

  test('logs and carries on when push is not set up in the build', async () => {
    (Notifications.getExpoPushTokenAsync as jest.Mock).mockRejectedValue(
      new Error('Default FirebaseApp is not initialized'),
    );
    const service = loadService();
    await expect(service.register()).resolves.toBeNull();
    expect(CrashLogger.error).toHaveBeenCalled();
    expect(service.isRegistered()).toBe(false);
  });

  test('is not registered if saving the token fails', async () => {
    rpc.mockResolvedValue({ error: { message: 'Invalid push token' } });
    const service = loadService();
    await expect(service.register()).resolves.toBeNull();
    expect(service.isRegistered()).toBe(false);
  });

  test('registering twice at once saves the token once', async () => {
    const service = loadService();
    await Promise.all([service.register(), service.register()]);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  test('unregister removes the token and stops listening for changes', async () => {
    const remove = jest.fn();
    (Notifications.addPushTokenListener as jest.Mock).mockReturnValueOnce({ remove });
    const service = loadService();
    await service.register();
    rpc.mockClear();

    await service.unregister();
    expect(rpc).toHaveBeenCalledWith('unregister_push_token', { p_token: 'ExponentPushToken[abc]' });
    expect(remove).toHaveBeenCalled();
    expect(service.isRegistered()).toBe(false);

    rpc.mockClear();
    await service.unregister();
    expect(rpc).not.toHaveBeenCalled();
  });

  test('unregisterAll removes every device once, and only if this device ever registered', async () => {
    await AsyncStorage.clear();
    const service = loadService();
    await service.unregisterAll();
    expect(rpc).not.toHaveBeenCalled();

    await service.register();
    rpc.mockClear();
    await service.unregisterAll();
    expect(rpc).toHaveBeenCalledWith('unregister_my_push_tokens');
    expect(service.isRegistered()).toBe(false);

    rpc.mockClear();
    await service.unregisterAll();
    expect(rpc).not.toHaveBeenCalled();
  });
});
