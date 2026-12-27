/*
 * GiftList's service worker, for push notifications in the web version
 * (docs/WEB_APP.md). It does nothing else: no caching, no offline mode.
 *
 * - push: shows the notification the server sent (supabase/functions/web-push).
 *   Messages are JSON: { title, body, data }.
 * - notificationclick: brings GiftList to the front (or opens it) and tells the
 *   app what was tapped, so it opens the same screen as on a phone
 *   (src/services/WebPushService.ts).
 *
 * Safari stops delivering to a site that receives pushes without showing a
 * notification, so on Apple's browsers every push is shown, even while the app
 * is open. Elsewhere a push is skipped while GiftList is open and in front:
 * the app shows its own banner for the same event.
 */

/* eslint-env serviceworker */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const isAppleWebKit = /AppleWebKit/.test(self.navigator.userAgent) && !/Chrome|Chromium|Edg|Firefox|FxiOS|CriOS/.test(self.navigator.userAgent);

function readMessage(event) {
  try {
    const message = event.data ? event.data.json() : null;
    if (message && typeof message === 'object') return message;
  } catch (e) {
    // Not JSON: show it as text below.
  }
  return { title: 'GiftList', body: event.data ? event.data.text() : '' };
}

async function appInFront() {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return windows.some((client) => client.visibilityState === 'visible' && client.focused);
}

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      const message = readMessage(event);
      if (!isAppleWebKit && (await appInFront())) return;
      const data = message.data && typeof message.data === 'object' ? message.data : {};
      // One notification per chat or list, replaced by the next one, so a busy
      // chat doesn't fill the notification centre.
      const tag = data.conversationId
        ? 'chat:' + data.conversationId
        : data.listId
          ? 'list:' + data.eventType + ':' + data.listId
          : undefined;
      await self.registration.showNotification(String(message.title || 'GiftList'), {
        body: String(message.body || ''),
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        data,
        tag,
        renotify: Boolean(tag),
        silent: data.notificationKind === 'silent',
      });
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const client = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (client) {
        // Tell the app first: if the browser won't bring it to the front, it
        // still opens the right screen.
        client.postMessage({ type: 'giftlist-notification-click', data });
        await client.focus().catch(() => {});
        return;
      }
      // Not open: start it with what was tapped in the address, which the app
      // reads once and then clears.
      const url = new URL('/lists', self.location.origin);
      url.searchParams.set('notification', JSON.stringify(data));
      await self.clients.openWindow(url.href);
    })()
  );
});
