/** Pages kept through sign-in in the web version. */
import { Platform } from 'react-native';
import { INVITE_MAX_AGE_MS, PAGE_MAX_AGE_MS, pendingInviteCode, pendingPage, rememberPage, takePendingPage, webLinking } from './webLinking';

jest.mock('../services/ListService', () => ({ ListService: {} }));

const savedWindow = (globalThis as any).window;
const savedOS = Platform.OS;
let stored: Map<string, string>;
beforeEach(() => {
  (Platform as any).OS = 'web';
  stored = new Map();
  (globalThis as any).window = {
    location: new URL('https://gifttrack.app/'),
    localStorage: {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => void stored.set(k, v),
      removeItem: (k: string) => void stored.delete(k),
    },
  };
  takePendingPage();
});
afterEach(() => {
  (Platform as any).OS = savedOS;
  (globalThis as any).window = savedWindow;
});

/** What another tab, which only shares storage, would see. */
const inAnotherTab = (check: () => void) => {
  const copy = new Map(stored);
  takePendingPage();
  copy.forEach((v, k) => stored.set(k, v));
  check();
};

it('keeps the page and hands it over once', () => {
  rememberPage('/account/settings', 1000);
  expect(pendingInviteCode(1000)).toBeNull();
  expect(takePendingPage(2000)).toBe('/account/settings');
  expect(takePendingPage(2000)).toBeNull();
});

it('keeps an invite for a week in every tab, and other pages for an hour', () => {
  rememberPage('/abc1234', 0);
  inAnotherTab(() => {
    expect(pendingInviteCode(INVITE_MAX_AGE_MS)).toBe('ABC1234');
    expect(pendingPage(INVITE_MAX_AGE_MS + 1)).toBeNull();
  });
  rememberPage('/friends', 0);
  inAnotherTab(() => {
    expect(pendingPage(PAGE_MAX_AGE_MS)).toBe('/friends');
    expect(pendingPage(PAGE_MAX_AGE_MS + 1)).toBeNull();
  });
});

it('ignores sign-in pages, unknown pages and tampered storage', () => {
  rememberPage('/login');
  rememberPage('/nope');
  expect(pendingPage()).toBeNull();
  stored.set('giftlist.pendingPage', JSON.stringify({ path: 'https://evil.example/', at: Date.now() }));
  expect(pendingPage()).toBeNull();
  stored.set('giftlist.pendingPage', 'not json');
  expect(takePendingPage()).toBeNull();
});

it('still works in the tab when the browser blocks storage', () => {
  Object.defineProperty((globalThis as any).window, 'localStorage', { get: () => { throw new Error('blocked'); } });
  rememberPage('/ABC1234');
  expect(takePendingPage()).toBe('/ABC1234');
});

it('does nothing on phones', () => {
  (Platform as any).OS = 'android';
  rememberPage('/ABC1234');
  expect(pendingPage()).toBeNull();
  expect(webLinking()).toBeUndefined();
});
