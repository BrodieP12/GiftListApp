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
 * - `https://gifttrack.app/ABC1234`: the list's address in the web version
 *   and an Android App Link, tappable everywhere. The host is baked into the
 *   build (app.config.js) and serves `/.well-known/assetlinks.json` for this
 *   app (public/). Without the app, it opens in the browser. The longer
 *   `/list/ABC1234` and `/join/ABC1234`, shared before, still work, and are
 *   the only ones that open the app in builds up to 1.1.0 (versionCode 22)
 *   and on Android 11 and older.
 *
 * All of it is behind the `invite-links` PostHog flag: while it's off, share
 * messages carry only the code and opened links are ignored, so the domain
 * can be set up (and the app verified for it) before anyone relies on it.
 *
 * Opening a link only fills in the code on the Join screen; joining is still
 * the user's tap, so a link can't add someone to a list unseen.
 *
 * The web version doesn't use this: there, a list's address is one of the
 * app's pages (navigation/webRoutes).
 */
import { useEffect, useRef } from 'react';
import { Linking, Platform } from 'react-native';
import Constants from 'expo-constants';
import { CrashLogger } from './LoggingService';
import { posthog } from '../config/posthog';
import { FeatureFlags } from '../hooks/useFlag';

const APP_SCHEME = 'giftlistapp';
const ANDROID_PACKAGE = 'com.brodiepasker.giftlistapp';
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
  const code = match?.[1]?.toUpperCase() ?? bareCode(url, host);
  return code && SHARE_CODE.test(code) ? code : null;
}

/** The code in `https://host/ABC1234`. Upper case only: `/account` and `/friends` are pages. */
const bareCode = (url: string, host: string | null): string | null =>
  host && url.toLowerCase().startsWith(`https://${host}/`)
    ? /^([A-Z0-9]{7})\/?(?:[?#]|$)/.exec(url.slice(`https://${host}/`.length))?.[1] ?? null
    : null;

/**
 * The link to share for a list's code: an https App Link once a host is set
 * up, otherwise null (callers keep sharing the code as text).
 */
export function buildInviteLink(shareCode: string, host = inviteLinkHost()): string | null {
  return host ? `https://${host}/${shareCode.toUpperCase()}` : null;
}

/** The app-scheme link for a list's code, for QR codes. */
export function buildAppInviteLink(shareCode: string): string {
  return `${APP_SCHEME}://list/${shareCode.toUpperCase()}`;
}

/**
 * For an Android browser: opens the list in the installed app, or
 * `fallbackUrl` when it isn't installed.
 */
export function buildAndroidAppLink(shareCode: string, fallbackUrl: string): string {
  return `intent://list/${shareCode.toUpperCase()}#Intent;scheme=${APP_SCHEME};package=${ANDROID_PACKAGE};` +
    `S.browser_fallback_url=${encodeURIComponent(fallbackUrl)};end`;
}

/**
 * Listens for invite links (the one that opened the app, and any while it
 * runs) and calls `onInvite` with the share code. Pass `enabled` false while
 * signed out; a link that opened the app is then handled once signed in.
 * Phones only.
 */
export function useInviteLinks(onInvite: (shareCode: string) => void, enabled: boolean) {
  const onInviteRef = useRef(onInvite);
  onInviteRef.current = onInvite;
  const handledInitial = useRef(false);

  useEffect(() => {
    if (!enabled || Platform.OS === 'web') return;
    const handle = (url: string | null) => {
      const code = parseInviteLink(url);
      if (!code) return;
      posthog?.capture('invite_link_opened', { https: Boolean(url?.startsWith('https://')), web: false });
      onInviteRef.current(code);
    };
    if (!handledInitial.current) {
      handledInitial.current = true;
      Linking.getInitialURL()
        .then(handle)
        .catch((error) => CrashLogger.error(error, 'useInviteLinks.getInitialURL'));
    }
    const subscription = Linking.addEventListener('url', ({ url }) => handle(url));
    return () => subscription.remove();
  }, [enabled]);
}
