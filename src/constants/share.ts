/**
 * share.ts
 *
 * Links used when a list is shared outside the app (text, email, WhatsApp…).
 *
 * APP_WEBSITE_URL is GiftList's website (public/welcome.html). Share messages send
 * people who don't have GiftList yet there rather than straight to the Play
 * tester sign-up: the site explains the app and links on to the right place
 * to install it, so the store link can change without a new app build.
 *
 * To point shares at a different page, set EXPO_PUBLIC_APP_WEBSITE_URL for the
 * build, or change the default below. The value is baked in when the JS
 * bundle is built, so an OTA update is enough to change it.
 */
const DEFAULT_APP_WEBSITE_URL = 'https://gifttrack.app';

export const APP_WEBSITE_URL =
  process.env.EXPO_PUBLIC_APP_WEBSITE_URL?.trim() || DEFAULT_APP_WEBSITE_URL;
