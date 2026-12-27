/** Pages kept through sign-in in the web version. */
import React from 'react';
import { Platform } from 'react-native';
import { act, create } from 'react-test-renderer';
import { INVITE_MAX_AGE_MS, PAGE_MAX_AGE_MS, pendingPage, rememberPage, takePendingPage, useReturnToPage, webLinking } from './webLinking';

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
  expect(takePendingPage(2000)).toBe('/account/settings');
  expect(takePendingPage(2000)).toBeNull();
});

it('keeps an invite for a week in every tab, and other pages for an hour', () => {
  rememberPage('/abc1234', 0);
  inAnotherTab(() => {
    expect(pendingPage(INVITE_MAX_AGE_MS)).toBe('/abc1234');
    expect(pendingPage(INVITE_MAX_AGE_MS + 1)).toBeNull();
  });
  rememberPage('/friends', 0);
  inAnotherTab(() => {
    expect(pendingPage(PAGE_MAX_AGE_MS)).toBe('/friends');
    expect(pendingPage(PAGE_MAX_AGE_MS + 1)).toBeNull();
  });
});

it('keeps an invite when My Lists is opened signed out, as after confirming an email', () => {
  rememberPage('/ABC1234');
  rememberPage('/lists');
  rememberPage('/lists/');
  expect(takePendingPage()).toBe('/ABC1234');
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

describe('an invite opened signed out', () => {
  const login = { routes: [{ name: 'Login' }] } as any;
  let root: ReturnType<typeof create>;
  let status: (s: 'loading' | 'signed-out' | 'signed-in') => void;
  const nav = { isReady: () => true, resetRoot: jest.fn() };
  beforeEach(() => {
    nav.resetRoot.mockClear();
    const Probe = ({ s }: { s: any }) => { useReturnToPage({ current: nav }, s); return null; };
    act(() => { root = create(React.createElement(Probe, { s: 'loading' })); });
    status = (s) => act(() => root.update(React.createElement(Probe, { s })));
  });
  afterEach(() => act(() => root.unmount()));

  it('shows the sign-in screen at the invite’s own address', () => {
    status('signed-out');
    expect(webLinking()!.getStateFromPath!('/ABC1234', undefined)?.routes[0].name).toBe('Login');
    expect(webLinking()!.getPathFromState!(login, undefined)).toBe('/ABC1234');
    status('signed-in');
    expect(webLinking()!.getStateFromPath!('/ABC1234', undefined)?.routes[0].name).toBe('ListsTab');
  });

  it('opens it after signing in or creating an account elsewhere, once', () => {
    status('signed-out');
    webLinking()!.getStateFromPath!('/ABC1234', undefined);
    (globalThis as any).window.location = new URL('https://gifttrack.app/lists');
    status('signed-in');
    expect(nav.resetRoot).toHaveBeenCalledTimes(1);
    expect(nav.resetRoot.mock.calls[0][0].routes[0].state.routes[1]).toEqual({ name: 'ListLink', params: { code: 'ABC1234' } });
    expect(pendingPage()).toBeNull();
    expect(webLinking()!.getPathFromState!(login, undefined)).toBe('/login');
  });

  it('doesn’t open it twice when it is already in front', () => {
    status('signed-out');
    webLinking()!.getStateFromPath!('/ABC1234', undefined);
    (globalThis as any).window.location = new URL('https://gifttrack.app/ABC1234');
    status('signed-in');
    expect(nav.resetRoot).not.toHaveBeenCalled();
    expect(pendingPage()).toBeNull();
  });
});

it('does nothing on phones', () => {
  (Platform as any).OS = 'android';
  rememberPage('/ABC1234');
  expect(pendingPage()).toBeNull();
  expect(webLinking()).toBeUndefined();
});
