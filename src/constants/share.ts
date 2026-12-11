/**
 * share.ts
 *
 * Links used when a list is shared outside the app (text, email, WhatsApp…).
 *
 * TESTER_INVITE_URL is the Google Play tester sign-up link. Anyone who opens
 * it can join the testing program and install the app, so every shared list
 * doubles as an invite for people who don't have GiftList yet.
 *
 * To point shares at a different link (e.g. the internal-testing link copied
 * from Play Console → Testing → Internal testing → Testers → "Copy link"),
 * set EXPO_PUBLIC_TESTER_INVITE_URL for the build, or change the default
 * below. The value is baked in when the JS bundle is built, so an OTA update
 * is enough to change it.
 */
const DEFAULT_TESTER_INVITE_URL =
  'https://play.google.com/apps/testing/com.brodiepasker.giftlistapp';

export const TESTER_INVITE_URL =
  process.env.EXPO_PUBLIC_TESTER_INVITE_URL?.trim() || DEFAULT_TESTER_INVITE_URL;
