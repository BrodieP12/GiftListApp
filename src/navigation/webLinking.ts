/**
 * webLinking.ts
 *
 * Connects the web version's address bar to the app's screens (`webRoutes`
 * has the addresses). Does nothing on phones, whose links are handled by
 * `InviteLinks` and `useAuth`.
 *
 * Someone who opens a page signed out sees the sign-in screen at that same
 * address (gifttrack.app/CODE for an invite). The page is kept in the browser
 * and opened once they've signed in or created an account: an invite (a list's address) for a week, because signing up can finish in
 * another tab after confirming an email, and any other page for an hour.
 */
import { useEffect } from 'react';
import { Platform } from 'react-native';
import type { LinkingOptions } from '@react-navigation/native';
import { ListService } from '../services/ListService';
import { listLinkFromPath, needsSignIn, NavState, pathFromState, stateFromPath } from './webRoutes';

const isWeb = () => Platform.OS === 'web' && typeof window !== 'undefined';

// Whether pages need signing in for right now; set by useReturnToPage.
let signedOut = false;
// The page this tab was opened at, waiting for sign-in. Also covers browsers
// that won't store it.
let pendingInTab: string | null = null;

/** `linking` for NavigationContainer on the web; undefined on phones. */
export const webLinking = (): LinkingOptions<any> | undefined =>
  isWeb()
    ? {
        prefixes: [],
        getStateFromPath: (path) => {
          if (signedOut && needsSignIn(path)) {
            rememberPage(path);
            return stateFromPath('/login') as any;
          }
          return stateFromPath(path) as any;
        },
        getPathFromState: (state) => {
          const path = pathFromState(state as NavState);
          return path === '/login' && pendingInTab ? pendingInTab : path;
        },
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

/**
 * Keeps `path` for after sign-in, if it's a page that needs it. Not My Lists:
 * that opens anyway, and it is where the confirmation email's link leads, so
 * it must not replace the invite someone signed up from.
 */
export function rememberPage(path: string, now = Date.now()): void {
  if (!isWeb() || !needsSignIn(path) || pathFromState(stateFromPath(path)!) === '/lists') return;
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

/**
 * Tells the addresses above whether someone is signed in, and returns a
 * function that opens the page waiting for sign-in: call it when navigation
 * is ready (it also runs whenever someone signs in).
 */
export function useReturnToPage(navigationRef: { current: any }, status: 'loading' | 'signed-out' | 'signed-in') {
  // Set while rendering: navigation reads the address as soon as it mounts.
  signedOut = status === 'signed-out';

  const open = () => {
    const nav = navigationRef.current;
    if (!isWeb() || status !== 'signed-in' || !nav?.isReady?.()) return;
    // Navigation already opened the page in the address bar.
    const alreadyOpen = window.location.pathname !== '/lists' && needsSignIn(window.location.pathname);
    // Not this tab's own page: an older one keeps waiting for a plain visit.
    if (alreadyOpen && !pendingInTab) return;
    const path = takePendingPage();
    if (path && !alreadyOpen) nav.resetRoot(stateFromPath(path));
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
