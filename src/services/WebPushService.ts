/**
 * WebPushService.ts
 *
 * Push notifications in the web version (docs/WEB_APP.md): the browser
 * counterpart of PushNotificationService's Expo token. Web only; nothing here
 * runs on phones.
 *
 * - The service worker (public/push-sw.js) receives pushes and shows them.
 * - This module subscribes the browser with its push service, using the
 *   site's public key from the web-push Edge Function, and saves the
 *   subscription with `register_web_push` (migration 034). The database then
 *   queues the same notifications for it as for a phone.
 * - Taps on a notification come back here (`onNotificationClick`) so the app
 *   opens the same screen as on a phone.
 *
 * iPhone and iPad only allow web push in an app added to the Home Screen
 * (iOS 16.4 and later), and only after a tap asks for permission.
 */

import { supabase } from '../api/supabase';
import { CrashLogger } from './LoggingService';
import { NotificationActionData } from '../types/notifications';

/** What this browser can do: push works, push needs the app on the Home Screen first (iPhone/iPad in Safari), or no push. */
export type WebPushSupport = 'supported' | 'needs-home-screen' | 'unsupported';

/** The browser's notification permission, or 'unsupported' where there's no web push. */
export type WebPushPermission = 'granted' | 'denied' | 'default' | 'unsupported';

const SERVICE_WORKER_URL = '/push-sw.js';
const CLICK_MESSAGE = 'giftlist-notification-click';
/** The address parameter the service worker opens the app with after a tap (push-sw.js). */
const CLICK_PARAM = 'notification';

let currentEndpoint: string | null = null;
let publicKey: string | null = null;

function isAppleMobile(): boolean {
  const nav = globalThis.navigator as (Navigator & { standalone?: boolean }) | undefined;
  if (!nav) return false;
  // iPadOS reports itself as a Mac; a touch screen gives it away.
  return /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
}

function isHomeScreenApp(): boolean {
  const nav = globalThis.navigator as (Navigator & { standalone?: boolean }) | undefined;
  return nav?.standalone === true || globalThis.matchMedia?.('(display-mode: standalone)').matches === true;
}

function hasPushApis(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

function toBase64Url(buffer: ArrayBuffer | null): string {
  if (!buffer) return '';
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function sitePublicKey(): Promise<string> {
  if (publicKey) return publicKey;
  const { data, error } = await supabase.functions.invoke('web-push', { body: { action: 'public-key' } });
  if (error) throw error;
  const key = (data as { publicKey?: unknown } | null)?.publicKey;
  if (typeof key !== 'string' || !key) throw new Error('web-push gave no public key');
  publicKey = key;
  return key;
}

/** The browser's subscription for this site's key, making one if needed. */
async function subscribe(key: string): Promise<PushSubscription> {
  const registration = await navigator.serviceWorker.register(SERVICE_WORKER_URL);
  await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  if (existing) {
    // A subscription made with another key (the key was replaced) can't receive pushes.
    if (toBase64Url(existing.options.applicationServerKey) === key) return existing;
    await existing.unsubscribe().catch(() => {});
  }
  return registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: fromBase64Url(key),
  });
}

/** Reads (and removes from the address bar) what was tapped when a notification opened the app. */
function takeLaunchClick(): NotificationActionData | null {
  try {
    const url = new URL(window.location.href);
    const raw = url.searchParams.get(CLICK_PARAM);
    if (raw === null) return null;
    url.searchParams.delete(CLICK_PARAM);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? (data as NotificationActionData) : null;
  } catch {
    return null;
  }
}

export const WebPushService = {
  support(): WebPushSupport {
    if (isAppleMobile() && !isHomeScreenApp()) return 'needs-home-screen';
    return hasPushApis() ? 'supported' : 'unsupported';
  },

  permission(): WebPushPermission {
    if (!hasPushApis()) return 'unsupported';
    return Notification.permission as WebPushPermission;
  },

  /**
   * Shows the browser's permission prompt. Call it straight from a tap, before
   * any other await: Safari only shows the prompt in response to one.
   */
  requestPermission(): Promise<boolean> {
    if (!hasPushApis()) return Promise.resolve(false);
    if (Notification.permission !== 'default') return Promise.resolve(Notification.permission === 'granted');
    try {
      return Notification.requestPermission()
        .then((result) => result === 'granted')
        .catch((err) => {
          CrashLogger.error(err, 'WebPushService.requestPermission');
          return false;
        });
    } catch (err) {
      CrashLogger.error(err, 'WebPushService.requestPermission');
      return Promise.resolve(false);
    }
  },

  /**
   * Subscribes this browser and saves it for the signed-in user. Needs the
   * permission already granted. Never throws; returns the endpoint, or null.
   */
  async register(): Promise<string | null> {
    if (WebPushService.permission() !== 'granted') return null;
    try {
      const subscription = await subscribe(await sitePublicKey());
      const json = subscription.toJSON();
      const { error } = await supabase.rpc('register_web_push', {
        p_endpoint: subscription.endpoint,
        p_p256dh: json.keys?.p256dh ?? toBase64Url(subscription.getKey('p256dh')),
        p_auth: json.keys?.auth ?? toBase64Url(subscription.getKey('auth')),
      });
      if (error) throw error;
      currentEndpoint = subscription.endpoint;
      return currentEndpoint;
    } catch (error) {
      CrashLogger.error(error, 'WebPushService.register');
      return null;
    }
  },

  /**
   * Stops pushes to this browser for the current user. The browser keeps its
   * subscription, which moves to whoever signs in next. Never throws.
   */
  async unregister(): Promise<void> {
    const endpoint = currentEndpoint;
    currentEndpoint = null;
    if (!endpoint) return;
    try {
      const { error } = await supabase.rpc('unregister_web_push', { p_endpoint: endpoint });
      if (error) throw error;
    } catch (error) {
      CrashLogger.error(error, 'WebPushService.unregister');
    }
  },

  /** Forgets this session's registration (after the server removed every device). */
  forget(): void {
    currentEndpoint = null;
  },

  isRegistered(): boolean {
    return currentEndpoint !== null;
  },

  /**
   * Calls `onClick` with a tapped notification's data: once at start if a tap
   * opened the app, then for each tap while it's open. Returns a function
   * that stops listening.
   */
  onNotificationClick(onClick: (data: NotificationActionData) => void): () => void {
    if (typeof window === 'undefined') return () => {};
    const launch = takeLaunchClick();
    if (launch) onClick(launch);
    if (!('serviceWorker' in navigator)) return () => {};
    const listener = (event: MessageEvent) => {
      const message = event.data as { type?: unknown; data?: unknown } | null;
      if (message?.type === CLICK_MESSAGE && message.data && typeof message.data === 'object') {
        onClick(message.data as NotificationActionData);
      }
    };
    navigator.serviceWorker.addEventListener('message', listener);
    return () => navigator.serviceWorker.removeEventListener('message', listener);
  },

  /** Test hook. */
  resetForTests(): void {
    currentEndpoint = null;
    publicKey = null;
  },
};
