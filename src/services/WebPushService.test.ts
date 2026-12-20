jest.mock('./LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../api/supabase', () => ({
  supabase: { rpc: jest.fn(), functions: { invoke: jest.fn() } },
}));

import { supabase } from '../api/supabase';
import { CrashLogger } from './LoggingService';
import { WebPushService } from './WebPushService';

const rpc = supabase.rpc as jest.Mock;
const invoke = supabase.functions.invoke as jest.Mock;

// The site's public key (65 bytes, base64url) and another one.
const SITE_KEY = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
const OLD_KEY = 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM';

const keyBytes = (key: string) => {
  const b64 = key.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0)).buffer;
};

/** A pretend browser: Notification, service worker and push manager. */
function fakeBrowser(options: { userAgent?: string; standalone?: boolean; permission?: string; push?: boolean } = {}) {
  const messageListeners: ((event: MessageEvent) => void)[] = [];
  const makeSubscription = (endpoint: string, key: string) => ({
    endpoint,
    options: { applicationServerKey: keyBytes(key) },
    toJSON: () => ({ endpoint, keys: { p256dh: 'p256dh-key', auth: 'auth-secret' } }),
    getKey: () => null,
    unsubscribe: jest.fn().mockResolvedValue(true),
  });
  type FakeSubscription = ReturnType<typeof makeSubscription>;
  const pushManager: {
    current: FakeSubscription | null;
    getSubscription: jest.Mock;
    subscribe: jest.Mock;
  } = {
    current: null,
    getSubscription: jest.fn(async () => pushManager.current),
    subscribe: jest.fn(async (opts: { applicationServerKey: Uint8Array }): Promise<FakeSubscription> => {
      const key = btoa(String.fromCharCode(...opts.applicationServerKey))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
      pushManager.current = makeSubscription('https://web.push.apple.com/new', key);
      return pushManager.current;
    }),
  };
  const serviceWorker = {
    register: jest.fn(async () => ({ pushManager })),
    ready: Promise.resolve(),
    addEventListener: jest.fn((_type: string, fn: (event: MessageEvent) => void) => messageListeners.push(fn)),
    removeEventListener: jest.fn(),
  };
  const notification = {
    permission: options.permission ?? 'default',
    requestPermission: jest.fn(async () => 'granted'),
  };
  const nav: Record<string, unknown> = {
    userAgent: options.userAgent ?? 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130',
    maxTouchPoints: 0,
    standalone: options.standalone,
  };
  const win: Record<string, unknown> = {
    location: { href: 'https://app.gifttrack.app/' },
    history: { state: null, replaceState: jest.fn() },
    matchMedia: () => ({ matches: options.standalone === true }),
  };
  if (options.push !== false) {
    nav.serviceWorker = serviceWorker;
    win.PushManager = function PushManager() {};
    win.Notification = notification;
  }
  Object.assign(globalThis, { window: win, navigator: nav, Notification: notification });
  (globalThis as any).matchMedia = win.matchMedia;
  return { pushManager, serviceWorker, notification, win, makeSubscription, messageListeners };
}

const savedGlobals = {
  window: (globalThis as any).window,
  navigator: (globalThis as any).navigator,
  Notification: (globalThis as any).Notification,
  matchMedia: (globalThis as any).matchMedia,
};

beforeEach(() => {
  jest.clearAllMocks();
  WebPushService.resetForTests();
  rpc.mockResolvedValue({ error: null });
  invoke.mockResolvedValue({ data: { publicKey: SITE_KEY }, error: null });
});

afterAll(() => Object.assign(globalThis, savedGlobals));

describe('support', () => {
  it('needs the Home Screen on an iPhone or iPad in Safari', () => {
    fakeBrowser({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) Safari/604.1', push: false });
    expect(WebPushService.support()).toBe('needs-home-screen');
    fakeBrowser({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15' });
    (globalThis as any).navigator.maxTouchPoints = 5; // iPadOS calls itself a Mac
    expect(WebPushService.support()).toBe('needs-home-screen');
  });

  it('works in a home-screen app and in desktop browsers', () => {
    fakeBrowser({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)', standalone: true });
    expect(WebPushService.support()).toBe('supported');
    fakeBrowser();
    expect(WebPushService.support()).toBe('supported');
    fakeBrowser({ push: false });
    expect(WebPushService.support()).toBe('unsupported');
    expect(WebPushService.permission()).toBe('unsupported');
  });
});

describe('requestPermission', () => {
  it('asks only while the browser has not been answered', async () => {
    const browser = fakeBrowser();
    await expect(WebPushService.requestPermission()).resolves.toBe(true);
    expect(browser.notification.requestPermission).toHaveBeenCalledTimes(1);

    const blocked = fakeBrowser({ permission: 'denied' });
    await expect(WebPushService.requestPermission()).resolves.toBe(false);
    expect(blocked.notification.requestPermission).not.toHaveBeenCalled();
  });

  it('asks synchronously, so Safari counts it as part of the tap', () => {
    const browser = fakeBrowser();
    void WebPushService.requestPermission();
    expect(browser.notification.requestPermission).toHaveBeenCalledTimes(1);
  });
});

describe('register', () => {
  it('does nothing without permission', async () => {
    const browser = fakeBrowser({ permission: 'default' });
    await expect(WebPushService.register()).resolves.toBeNull();
    expect(browser.serviceWorker.register).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('subscribes with the site key and saves the subscription', async () => {
    const browser = fakeBrowser({ permission: 'granted' });
    await expect(WebPushService.register()).resolves.toBe('https://web.push.apple.com/new');
    expect(invoke).toHaveBeenCalledWith('web-push', { body: { action: 'public-key' } });
    expect(browser.serviceWorker.register).toHaveBeenCalledWith('/push-sw.js');
    expect(browser.pushManager.subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true }));
    expect(rpc).toHaveBeenCalledWith('register_web_push', {
      p_endpoint: 'https://web.push.apple.com/new',
      p_p256dh: 'p256dh-key',
      p_auth: 'auth-secret',
    });
    expect(WebPushService.isRegistered()).toBe(true);
  });

  it('reuses a subscription made with the same key', async () => {
    const browser = fakeBrowser({ permission: 'granted' });
    browser.pushManager.current = browser.makeSubscription('https://web.push.apple.com/kept', SITE_KEY);
    await expect(WebPushService.register()).resolves.toBe('https://web.push.apple.com/kept');
    expect(browser.pushManager.subscribe).not.toHaveBeenCalled();
  });

  it('replaces a subscription made with an old key', async () => {
    const browser = fakeBrowser({ permission: 'granted' });
    const old = browser.makeSubscription('https://web.push.apple.com/old', OLD_KEY);
    browser.pushManager.current = old;
    await expect(WebPushService.register()).resolves.toBe('https://web.push.apple.com/new');
    expect(old.unsubscribe).toHaveBeenCalled();
  });

  it('logs and gives up quietly when the server refuses', async () => {
    fakeBrowser({ permission: 'granted' });
    rpc.mockResolvedValueOnce({ error: new Error('Invalid push subscription') });
    await expect(WebPushService.register()).resolves.toBeNull();
    expect(CrashLogger.error).toHaveBeenCalledWith(expect.any(Error), 'WebPushService.register');
    expect(WebPushService.isRegistered()).toBe(false);
  });
});

describe('unregister', () => {
  it('removes this browser for the signed-in user only once registered', async () => {
    fakeBrowser({ permission: 'granted' });
    await WebPushService.unregister();
    expect(rpc).not.toHaveBeenCalledWith('unregister_web_push', expect.anything());

    await WebPushService.register();
    await WebPushService.unregister();
    expect(rpc).toHaveBeenCalledWith('unregister_web_push', { p_endpoint: 'https://web.push.apple.com/new' });
    expect(WebPushService.isRegistered()).toBe(false);
  });
});

describe('onNotificationClick', () => {
  it('passes on the tap that opened the app and clears it from the address', () => {
    const browser = fakeBrowser();
    browser.win.location = {
      href: 'https://app.gifttrack.app/?notification=' + encodeURIComponent('{"eventType":"new_message","conversationId":"c1"}'),
    };
    const onClick = jest.fn();
    WebPushService.onNotificationClick(onClick);
    expect(onClick).toHaveBeenCalledWith({ eventType: 'new_message', conversationId: 'c1' });
    expect((browser.win.history as any).replaceState).toHaveBeenCalledWith(null, '', '/');
  });

  it('passes on taps from the service worker while open, and ignores other messages', () => {
    const browser = fakeBrowser();
    const onClick = jest.fn();
    const stop = WebPushService.onNotificationClick(onClick);
    const send = (data: unknown) => browser.messageListeners.forEach((fn) => fn({ data } as MessageEvent));
    send({ type: 'giftlist-notification-click', data: { eventType: 'friend_request_received' } });
    send({ type: 'something-else', data: { eventType: 'x' } });
    send('hello');
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onClick).toHaveBeenCalledWith({ eventType: 'friend_request_received' });
    stop();
    expect(browser.serviceWorker.removeEventListener).toHaveBeenCalled();
  });

  it('ignores a broken address', () => {
    const browser = fakeBrowser();
    browser.win.location = { href: 'https://app.gifttrack.app/?notification=%7Bnot-json' };
    const onClick = jest.fn();
    WebPushService.onNotificationClick(onClick);
    expect(onClick).not.toHaveBeenCalled();
  });
});
