/**
 * InviteLinks.ts
 *
 * Groundwork for tappable invite links (and QR codes, #17): a link that
 * opens GiftList and offers to join a list, instead of typing its share code.
 *
 * Two forms are understood:
 * - `giftlistapp://list/ABC1234`: the app's own scheme. Works in every
 *   build, but most messaging apps don't make it tappable, so it suits QR
 *   codes rather than messages.
 * - `https://gifttrack.app/list/ABC1234`: an Android App Link, tappable
 *   everywhere. The host is baked into the build (app.config.js, from
 *   1.1.0) and serves `/.well-known/assetlinks.json` for this app (web/).
 *   Without the app, the link opens a page there with the code and a link
 *   to install.
 *
 * All of it is behind the `invite-links` PostHog flag: while it's off, share
 * messages carry only the code and opened links are ignored, so the domain
 * can be set up (and the app verified for it) before anyone relies on it.
 *
 * Opening a link only fills in the code on the Join screen; joining is still
 * the user's tap, so a link can't add someone to a list unseen.
 *
 * The web version (app.gifttrack.app) also opens its own `/list/CODE` and
 * `/join/CODE` addresses: the invite page on gifttrack.app sends people
 * without the Android app there. The code is kept in the browser until the
 * person is signed in, so it survives signing up (whose confirmation email
 * may open in a new tab), and taken out of the address bar straight away.
 */
import { useEffect, useRef } from 'react';
import { Linking, Platform } from 'react-native';
import Constants from 'expo-constants';
import { CrashLogger } from './LoggingService';
import { posthog } from '../config/posthog';
import { FeatureFlags } from '../hooks/useFlag';

const APP_SCHEME = 'giftlistapp';
const SHARE_CODE = /^[A-Z0-9]{7}$/;

/** The host invite links use (app.config.js `extra.inviteLinkHost`); null if none. */
export const inviteLinkHost = (): string | null => {
  const host = (Constants.expoConfig?.extra as { inviteLinkHost?: string } | undefined)?.inviteLinkHost;
  return host?.trim().toLowerCase() || null;
};

/**
 * Whether invite links are switched on (the `invite-links` flag), for code
 * outside React. Off until PostHog says otherwise.
 */
export const inviteLinksEnabled = (): boolean =>
  posthog?.isFeatureEnabled?.(FeatureFlags.inviteLinks) === true;

/**
 * The share code in an invite link, upper-cased, or null when `url` isn't
 * one (a password-reset link, a shared item, anything else).
 */
export function parseInviteLink(url: string | null | undefined, host = inviteLinkHost()): string | null {
  if (!url) return null;
  const match =
    new RegExp(`^${APP_SCHEME}://(?:list|join)/([^/?#]+)`, 'i').exec(url) ??
    (host ? new RegExp(`^https://${host.replace(/\./g, '\\.')}/(?:list|join)/([^/?#]+)`, 'i').exec(url) : null);
  const code = match?.[1]?.toUpperCase() ?? null;
  return code && SHARE_CODE.test(code) ? code : null;
}

/**
 * The share code in a link to the web version's own site (`origin`, such as
 * `https://app.gifttrack.app`), or null. Separate from parseInviteLink so
 * the web version accepts its own address whichever host it is served on,
 * without phones accepting it.
 */
export function parseWebInviteLink(url: string | null | undefined, origin: string | undefined): string | null {
  if (!url || !origin) return null;
  const prefix = origin.toLowerCase() + '/';
  if (!url.toLowerCase().startsWith(prefix)) return null;
  const match = /^(?:list|join)\/([^/?#]+)/i.exec(url.slice(prefix.length));
  const code = match?.[1]?.toUpperCase() ?? null;
  return code && SHARE_CODE.test(code) ? code : null;
}

const PENDING_KEY = 'giftlist.pendingInvite';
/** How long a web invite waits for its opener to sign in. */
export const PENDING_INVITE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const webStorage = (): Storage | null => {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null; // storage blocked (some private-browsing modes)
  }
};

/**
 * Web only: if the page was opened at an invite address, keeps the code for
 * after sign-in and puts the address bar back to the home page (so a reload
 * or a shared screenshot doesn't carry it). Returns the code, or null.
 */
export function stashWebInvite(url: string | null | undefined, now = Date.now()): string | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const code = parseWebInviteLink(url, window.location.origin);
  if (!code) return null;
  try {
    webStorage()?.setItem(PENDING_KEY, JSON.stringify({ code, at: now }));
  } catch {
    // Without storage the code still reaches the app in this tab, below.
  }
  window.history.replaceState(window.history.state, '', '/');
  return code;
}

/** Web only: takes the kept invite code, if one is waiting and still fresh. */
export function takeWebInvite(now = Date.now()): string | null {
  const storage = webStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(PENDING_KEY);
    if (!raw) return null;
    storage.removeItem(PENDING_KEY);
    const { code, at } = JSON.parse(raw) as { code?: unknown; at?: unknown };
    if (typeof code !== 'string' || !SHARE_CODE.test(code)) return null;
    if (typeof at !== 'number' || now - at > PENDING_INVITE_MAX_AGE_MS || at > now + 60_000) return null;
    return code;
  } catch {
    return null;
  }
}

/**
 * The link to share for a list's code: an https App Link once a host is set
 * up, otherwise null (callers keep sharing the code as text).
 */
export function buildInviteLink(shareCode: string, host = inviteLinkHost()): string | null {
  return host ? `https://${host}/list/${shareCode.toUpperCase()}` : null;
}

/** The app-scheme link for a list's code, for QR codes. */
export function buildAppInviteLink(shareCode: string): string {
  return `${APP_SCHEME}://list/${shareCode.toUpperCase()}`;
}

/**
 * Listens for invite links (the one that opened the app, and any while it
 * runs) and calls `onInvite` with the share code. Pass `enabled` false while
 * signed out; a link that opened the app is then handled once signed in.
 */
export function useInviteLinks(onInvite: (shareCode: string) => void, enabled: boolean) {
  const onInviteRef = useRef(onInvite);
  onInviteRef.current = onInvite;
  const handledInitial = useRef(false);
  // Web: the code from an invite address this tab opened at, until handled.
  const webInitial = useRef<string | null>(null);

  // Web: catch an invite address at once, signed in or not, so it is kept
  // through sign-in or sign-up and leaves the address bar.
  useEffect(() => {
    // Synchronous, so it has run before the effect below on the first render.
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    webInitial.current = stashWebInvite(window.location.href);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const open = (code: string, https: boolean) => {
      posthog?.capture('invite_link_opened', { https, web: Platform.OS === 'web' });
      onInviteRef.current(code);
    };
    const handle = (url: string | null) => {
      const code = parseInviteLink(url);
      if (code) open(code, Boolean(url?.startsWith('https://')));
    };
    if (!handledInitial.current) {
      handledInitial.current = true;
      if (Platform.OS === 'web') {
        // The kept code (this tab's, or one from a tab that signed up).
        const code = takeWebInvite() ?? webInitial.current;
        webInitial.current = null;
        if (code) open(code, true);
      } else {
        Linking.getInitialURL()
          .then(handle)
          .catch((error) => CrashLogger.error(error, 'useInviteLinks.getInitialURL'));
      }
    }
    const subscription = Linking.addEventListener('url', ({ url }) => handle(url));
    return () => subscription.remove();
  }, [enabled]);
}
