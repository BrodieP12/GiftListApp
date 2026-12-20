/**
 * The web version's invite addresses (app.gifttrack.app/list/CODE): parsed,
 * kept through sign-in, and taken out of the address bar.
 */
import { Platform } from 'react-native';
import React from 'react';
import { act, create } from 'react-test-renderer';
import {
  parseWebInviteLink,
  stashWebInvite,
  takeWebInvite,
  useInviteLinks,
  PENDING_INVITE_MAX_AGE_MS,
} from './InviteLinks';

jest.mock('../config/posthog', () => ({ posthog: { capture: jest.fn(), isFeatureEnabled: jest.fn() } }));
jest.mock('./LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));

const ORIGIN = 'https://app.gifttrack.app';

/** Renders useInviteLinks; `rerender(enabled)` changes whether it is on. */
function renderInviteHook(onInvite: (code: string) => void, enabled: boolean) {
  const Probe = ({ on }: { on: boolean }) => {
    useInviteLinks(onInvite, on);
    return null;
  };
  let root: ReturnType<typeof create>;
  act(() => {
    root = create(React.createElement(Probe, { on: enabled }));
  });
  return {
    rerender: (on: boolean) => act(() => root.update(React.createElement(Probe, { on }))),
  };
}

/** A pretend browser tab at `href`, with working localStorage and history. */
function fakeTab(href: string, storage: Map<string, string> = new Map()) {
  const location = new URL(href);
  const win = {
    location,
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    },
    history: {
      state: null,
      replaceState: jest.fn((_s: unknown, _t: string, path: string) => {
        win.location = new URL(path, location.origin);
      }),
    },
  };
  (globalThis as any).window = win;
  return { win, storage };
}

const savedWindow = (globalThis as any).window;
const savedOS = Platform.OS;
beforeEach(() => {
  (Platform as any).OS = 'web';
});
afterEach(() => {
  (Platform as any).OS = savedOS;
  (globalThis as any).window = savedWindow;
});

describe('parseWebInviteLink', () => {
  it('reads /list/ and /join/ on the site itself', () => {
    expect(parseWebInviteLink(`${ORIGIN}/list/abc1234`, ORIGIN)).toBe('ABC1234');
    expect(parseWebInviteLink(`${ORIGIN}/join/ABC1234?utm=x#y`, ORIGIN)).toBe('ABC1234');
    expect(parseWebInviteLink('http://localhost:8081/list/ABC1234', 'http://localhost:8081')).toBe('ABC1234');
  });

  it('ignores other sites, other pages and bad codes', () => {
    expect(parseWebInviteLink('https://evil.example/list/ABC1234', ORIGIN)).toBeNull();
    expect(parseWebInviteLink(`${ORIGIN}.evil.example/list/ABC1234`, ORIGIN)).toBeNull();
    expect(parseWebInviteLink(`${ORIGIN}/reset-password#x`, ORIGIN)).toBeNull();
    expect(parseWebInviteLink(`${ORIGIN}/list/ABC`, ORIGIN)).toBeNull();
    expect(parseWebInviteLink(`${ORIGIN}/x/list/ABC1234`, ORIGIN)).toBeNull();
    expect(parseWebInviteLink(`${ORIGIN}/list/ABC1234`, undefined)).toBeNull();
  });
});

describe('stashWebInvite and takeWebInvite', () => {
  it('keeps the code, clears the address bar, and hands it over once', () => {
    const { win } = fakeTab(`${ORIGIN}/list/ABC1234`);
    expect(stashWebInvite(win.location.href, 1000)).toBe('ABC1234');
    expect(win.history.replaceState).toHaveBeenCalledWith(null, '', '/');
    expect(takeWebInvite(2000)).toBe('ABC1234');
    expect(takeWebInvite(3000)).toBeNull();
  });

  it('leaves other pages alone', () => {
    const { win } = fakeTab(`${ORIGIN}/reset-password`);
    expect(stashWebInvite(win.location.href)).toBeNull();
    expect(win.history.replaceState).not.toHaveBeenCalled();
    expect(takeWebInvite()).toBeNull();
  });

  it('drops a code older than a week, or a tampered one', () => {
    const { win, storage } = fakeTab(`${ORIGIN}/list/ABC1234`);
    stashWebInvite(win.location.href, 0);
    expect(takeWebInvite(PENDING_INVITE_MAX_AGE_MS + 1)).toBeNull();
    storage.set('giftlist.pendingInvite', JSON.stringify({ code: '<script>', at: 0 }));
    expect(takeWebInvite(1)).toBeNull();
    storage.set('giftlist.pendingInvite', 'not json');
    expect(takeWebInvite(1)).toBeNull();
  });

  it('does nothing on phones', () => {
    (Platform as any).OS = 'android';
    const { win } = fakeTab(`${ORIGIN}/list/ABC1234`);
    expect(stashWebInvite(win.location.href)).toBeNull();
    expect(takeWebInvite()).toBeNull();
  });
});

describe('useInviteLinks on the web', () => {
  it('waits for sign-in, then opens the code from the address', () => {
    fakeTab(`${ORIGIN}/list/ABC1234`);
    const onInvite = jest.fn();
    const { rerender } = renderInviteHook(onInvite, false);
    expect(onInvite).not.toHaveBeenCalled();
    expect((globalThis as any).window.location.pathname).toBe('/');
    rerender(true);
    expect(onInvite).toHaveBeenCalledTimes(1);
    expect(onInvite).toHaveBeenCalledWith('ABC1234');
  });

  it('opens it at once for someone already signed in', () => {
    fakeTab(`${ORIGIN}/join/ZZZ9999`);
    const onInvite = jest.fn();
    renderInviteHook(onInvite, true);
    expect(onInvite).toHaveBeenCalledWith('ZZZ9999');
  });

  it('picks up a code kept by another tab (signed up there)', () => {
    const storage = new Map([['giftlist.pendingInvite', JSON.stringify({ code: 'QQQ1111', at: Date.now() })]]);
    fakeTab(`${ORIGIN}/`, storage);
    const onInvite = jest.fn();
    renderInviteHook(onInvite, true);
    expect(onInvite).toHaveBeenCalledWith('QQQ1111');
    expect(storage.size).toBe(0);
  });

  it('opens nothing on the plain home page', () => {
    fakeTab(`${ORIGIN}/`);
    const onInvite = jest.fn();
    renderInviteHook(onInvite, true);
    expect(onInvite).not.toHaveBeenCalled();
  });
});
