/**
 * webLinking.ts
 *
 * Connects the web version's address bar to the app's screens (`webRoutes`
 * has the addresses). Does nothing on phones, whose links are handled by
 * `InviteLinks` and `useAuth`.
 *
 * Someone who opens a page signed out sees the sign-in screen first. The
 * page they came for is kept in the browser and opened once they're in: an
 * invite (a list's address) for a week, because signing up can finish in
 * another tab after confirming an email, and any other page for an hour.
 */
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import type { LinkingOptions } from '@react-navigation/native';
import { ListService } from '../services/ListService';
import { listLinkFromPath, needsSignIn, NavState, pathFromState, stateFromPath } from './webRoutes';

const isWeb = () => Platform.OS === 'web' && typeof window !== 'undefined';

/** `linking` for NavigationContainer on the web; undefined on phones. */
export const webLinking = (): LinkingOptions<any> | undefined =>
  isWeb()
    ? {
        prefixes: [],
        getStateFromPath: (path) => stateFromPath(path) as any,
        getPathFromState: (state) => pathFromState(state as NavState),
      }
    : undefined;

const PENDING_KEY = 'giftlist.pendingPage';
export const INVITE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const PAGE_MAX_AGE_MS = 60 * 60 * 1000;

const storage = (): Storage | null => {
  if (!isWeb()) return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null; // storage blocked (some private-browsing modes)
  }
};

// The page asked for, for browsers that won't store it.
let pendingInTab: string | null = null;

/** Keeps `path` for after sign-in, if it's a page that needs it. */
export function rememberPage(path: string, now = Date.now()): void {
  if (!isWeb() || !needsSignIn(path)) return;
  pendingInTab = path;
  try {
    storage()?.setItem(PENDING_KEY, JSON.stringify({ path, at: now }));
  } catch {
    // Still kept for this tab.
  }
}

/** The page waiting for sign-in, or null if there is none or it is too old. */
export function pendingPage(now = Date.now()): string | null {
  if (!isWeb()) return null;
  try {
    const raw = storage()?.getItem(PENDING_KEY);
    if (raw) {
      const { path, at } = JSON.parse(raw) as { path?: unknown; at?: unknown };
      if (typeof path === 'string' && typeof at === 'number' && needsSignIn(path)) {
        const maxAge = listLinkFromPath(path)?.code ? INVITE_MAX_AGE_MS : PAGE_MAX_AGE_MS;
        if (now - at <= maxAge && at <= now + 60_000) return path;
      }
    }
  } catch {
    // Unreadable: as if nothing were kept.
  }
  return pendingInTab;
}

/** Takes the page waiting for sign-in, so it opens once. */
export function takePendingPage(now = Date.now()): string | null {
  const path = pendingPage(now);
  pendingInTab = null;
  try {
    storage()?.removeItem(PENDING_KEY);
  } catch {
    // Nothing was stored.
  }
  return path;
}

/** The share code of the invite waiting for sign-in, if that's what is waiting. */
export function pendingInviteCode(now = Date.now()): string | null {
  const path = pendingPage(now);
  return (path && listLinkFromPath(path)?.code) || null;
}

/**
 * Remembers the page this tab was opened at when nobody is signed in, and
 * returns a function that opens it: call it when navigation is ready and
 * whenever someone signs in.
 */
export function useReturnToPage(navigationRef: { current: any }, status: 'loading' | 'signed-out' | 'signed-in') {
  // Read before navigation rewrites the address for the sign-in screen.
  const [openedAt] = useState(() => (isWeb() ? window.location.pathname : null));
  // Set while rendering, so sign-in can already show the invite. Repeating it is harmless.
  const [remembered, setRemembered] = useState(false);
  if (openedAt && !remembered && status !== 'loading') {
    setRemembered(true);
    if (status === 'signed-out') rememberPage(openedAt);
  }

  const open = () => {
    const nav = navigationRef.current;
    if (!isWeb() || status !== 'signed-in' || !nav?.isReady?.()) return;
    // Opened signed in at a page of its own: that page wins over an older one.
    if (openedAt && needsSignIn(window.location.pathname) && window.location.pathname !== '/lists') return;
    const path = takePendingPage();
    if (path) nav.resetRoot(stateFromPath(path));
  };

  useEffect(open, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  return open;
}

/**
 * Web only: keeps the list's share code in its route, which is where its
 * address comes from. Checked whenever the list comes to the front, since
 * the owner can make it private or shared from its settings.
 */
export function useListAddress(navigation: any, listId: string, shareCode: string | null | undefined) {
  useEffect(() => {
    if (!isWeb()) return;
    let live = true;
    const load = () => {
      ListService.getList(listId)
        .then((list) => {
          const code = list?.shareCode ?? null;
          if (live && list && code !== (shareCode ?? null)) navigation.setParams({ shareCode: code });
        })
        .catch(() => { /* keeps the address it has */ });
    };
    if (shareCode === undefined) load();
    const unsubscribe = navigation.addListener?.('focus', load);
    return () => { live = false; unsubscribe?.(); };
  }, [navigation, listId, shareCode]);
}
