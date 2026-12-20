import { Platform } from 'react-native';

/**
 * "What's new" history shown to users, newest first.
 *
 * Each release: add an entry at the TOP whose `version` matches `expo.version`
 * in app.json for that build. Users who open that version for the first time
 * see its entry once; the full list is always available by tapping the version
 * number on the Profile tab. Write for users, not developers.
 *
 * An over-the-air update keeps the same `version`, so to announce one add
 * another entry at the top with that version and the next `update` number
 * (1, 2, …). Users who already saw the version's earlier entries are shown
 * only the new one.
 *
 * The web version (docs/WEB_APP.md) shows the same notes. Wrap a highlight in
 * `phone(…)` when it's about something the web version doesn't have (sharing
 * from other apps, vibration, Play Store updates): it's left out there, and an
 * entry left with nothing isn't shown there at all.
 */
export interface ReleaseNote {
  version: string;
  /** Set on entries for over-the-air updates to an existing version: 1, 2, … */
  update?: number;
  /** Release date, YYYY-MM-DD. */
  date: string;
  title: string;
  highlights: string[];
}

/** A highlight only the phone app has. */
interface PhoneOnlyHighlight {
  text: string;
  phoneOnly: true;
}

/** A release note as written below, before phone-only highlights are dropped for the web. */
export interface ReleaseNoteEntry extends Omit<ReleaseNote, 'highlights'> {
  highlights: (string | PhoneOnlyHighlight)[];
  /** The title in the web version, when `title` names something phone-only. */
  webTitle?: string;
}

/** Marks a highlight as being about the phone app only. */
const phone = (text: string): PhoneOnlyHighlight => ({ text, phoneOnly: true });

/** Identifies a note: its version, plus "#<update>" for an over-the-air update's entry. */
export function noteKey(note: ReleaseNote): string {
  return note.update ? `${note.version}#${note.update}` : note.version;
}

/** The notes as `platform` shows them: on the web, without phone-only highlights or entries left empty. */
export function releaseNotesFor(platform: string, entries: ReleaseNoteEntry[] = ALL_RELEASE_NOTES): ReleaseNote[] {
  return entries
    .map(({ webTitle, ...entry }) => ({
      ...entry,
      title: platform === 'web' && webTitle ? webTitle : entry.title,
      highlights: entry.highlights
        .filter((line) => typeof line === 'string' || platform !== 'web')
        .map((line) => (typeof line === 'string' ? line : line.text)),
    }))
    .filter((note) => note.highlights.length > 0);
}

export const ALL_RELEASE_NOTES: ReleaseNoteEntry[] = [
  {
    version: '1.1.0',
    date: '2026-12-17',
    title: 'GiftList 1.1: share, search and filter',
    webTitle: 'GiftList 1.1: search and filter',
    highlights: [
      phone('Found something you want? In Chrome, Amazon or almost any app, tap Share, then GiftList. Pick a list and the name, price and photos fill in for you.'),
      phone('Share photos from your gallery or a screenshot too. They go on the new item, ahead of any photos from its link.'),
      phone('Store links now open inside GiftList. Close the page to jump straight back to your list.'),
      phone('Feel a little buzz when you claim a gift. Don’t want it? Turn off Vibration in Settings › Appearance.'),
      'Search any list, and tap Filter to sort by price (tap Price again for highest first) or show just the gifts nobody has claimed yet.',
      'Tags you make are saved for next time: they show up as choices on every item you add.',
    ],
  },
  {
    version: '1.0.20',
    update: 3,
    date: '2026-12-16',
    title: 'Say what you want most',
    highlights: [
      'Mark items as Must Have, Would Love or Nice to Have, so the people buying know what matters most.',
      'Add tags like Books or Tech to your items, or type your own. Anyone looking at the list can tap a tag to see just those items.',
      'Sort a list by priority to see the Must Haves first.',
      'Each item now shows when it was added, so you can spot what’s new.',
      'Long descriptions are cut short on the list. Tap “Read more” to see the rest.',
    ],
  },
  {
    version: '1.0.20',
    update: 2,
    date: '2026-12-15',
    title: 'Photos everywhere',
    highlights: [
      'Add up to 6 photos to an item and swipe through them. Tap “Make cover” to choose the one shown on your list.',
      'Paste a store link and the product’s photos come in too, along with its name and price.',
      'Tap an item’s photo to see it full screen.',
      'Add a profile photo: tap your picture on the Profile tab. Your friends will see it in their friends list and messages.',
      'Give each list a cover photo in its settings, so it’s easy to tell your lists apart.',
      'Every photo is still checked automatically to keep GiftList safe for everyone.',
    ],
  },
  {
    version: '1.0.20',
    update: 1,
    date: '2026-12-14',
    title: 'Better links',
    highlights: [
      'Paste a store link, then tap “Fill In Details From Link”. A spinner shows while we read the page, and only the fields you left empty are filled in.',
      'Links that pick a colour or size (like “?variant=” links on many online stores) now fill in that exact option and its price.',
      'Name or description look messy? Tap Refine under the button to tidy them up. You’ll see the changes before anything is replaced.',
      'Want it every time? Turn on Refine for all your lists in Settings › List Preferences, or for one list in its settings. The tidied text goes straight in, with an Undo link if you’d rather keep the original.',
    ],
  },
  {
    version: '1.0.20',
    date: '2026-12-13',
    title: 'Notifications are here',
    highlights: [
      'GiftList can now notify you even when it’s closed: friend requests, messages, new items and people joining your lists. Choose which ones in Settings › Notifications.',
      'Mute a chat or a list with the bell at the top of its screen, or pick people and lists in Settings › Notifications.',
      'Edit an item after adding it: tap it on your list, then Edit Item. If you claimed something and it changes later, you’ll see “Changed since you claimed”.',
      'Leave a list someone shared with you, or remove people from your own lists. Archived lists have their own page in Settings.',
      'You can delete your account from Settings › Account.',
      phone('The GiftList icon is back on your home screen.'),
    ],
  },
  {
    version: '1.0.19',
    date: '2026-12-13',
    title: 'Edit your items',
    highlights: [
      'Change an item after adding it: tap it on your list, then Edit Item to update its name, price, link, description or photo.',
      'If you claimed something and the list owner changes it later, you’ll see “Changed since you claimed”, so you can check it’s still right.',
      'Leave a list someone shared with you, or remove people from your own lists.',
      'Archived lists now have their own page in Settings, where you can restore or delete them.',
      'You can delete your account from Settings › Account.',
      'Messages can now only be sent between friends, and lots of smaller fixes.',
    ],
  },
  {
    version: '1.0.18',
    update: 1,
    date: '2026-12-11',
    title: 'Share your lists anywhere',
    highlights: [
      'Tap Share next to a list’s code to send it by text, WhatsApp, email or any other app. The message tells your friends how to join, with your name on the invite.',
      'Friends who don’t have GiftList yet get a link to join the testers and install it.',
    ],
  },
  {
    version: '1.0.18',
    date: '2026-12-11',
    title: 'Reset your password',
    highlights: [
      'Forgot your password? Tap “Forgot password?” on the sign-in screen and we’ll email you a link. It opens GiftList so you can choose a new password and get straight back to your lists.',
      'Profile has a new Settings page, with Appearance settings: choose light, dark or match your phone, and turn seasonal themes and their animations on or off.',
      'Getting ready for notifications that reach you even when GiftList is closed.',
    ],
  },
  {
    version: '1.0.17',
    date: '2026-12-10',
    title: 'Seasonal themes',
    highlights: [
      'GiftList dresses up for the season: festive colors, a snowy header and gentle snowfall for Christmas, with Valentine’s and Halloween looks to come.',
      'Snow and other effects stay off if Reduce Motion is turned on in your phone’s settings.',
      phone('Small fixes and improvements now arrive automatically in the background, without a Play Store update.'),
      'Dark mode now looks right everywhere, including the feedback form and gift badges.',
    ],
  },
  {
    version: '1.0.16',
    date: '2026-12-10',
    title: 'Crash fix',
    highlights: [
      'Fixed a crash that could show “Something crashed” when opening the app.',
    ],
  },
  {
    version: '1.0.15',
    date: '2026-12-10',
    title: 'Usernames & one-tap updates',
    highlights: [
      'Pick a @username and find friends by searching their exact username.',
      phone('Update GiftList right inside the app — no trip to the Play Store, just tap Restart when it’s ready.'),
      'This “What’s new” page, so you can always see what changed. Tap the version number on your Profile to see past updates.',
      phone('The status bar now matches the app when you switch between light and dark mode.'),
      'Stronger privacy and security across your account, lists and feedback.',
    ],
  },
  {
    version: '1.0.14',
    date: '2026-11-26',
    title: 'Join lists with a code',
    highlights: [
      'Join a friend’s shared list by entering its share code.',
      'Groundwork for notifications about friend requests, messages and list activity.',
      'Your store preferences are kept safely on your phone if the connection drops.',
    ],
  },
  {
    version: '1.0.12',
    date: '2026-11-24',
    title: 'Store preferences & smoother scrolling',
    highlights: [
      'Choose your preferred stores in Account Settings; prices fall back to another store when needed.',
      'Smoother scrolling on all settings screens.',
      'Paste a product link to fill in its details automatically, with other stores to choose from.',
    ],
  },
  {
    version: '1.0.11',
    date: '2026-11-21',
    title: 'Getting ready for store preferences',
    highlights: ['Behind-the-scenes work to support picking your favourite stores.'],
  },
  {
    version: '1.0.10',
    date: '2026-11-20',
    title: 'A faster, live-updating GiftList',
    highlights: [
      'Lists, gifts and claims now update live across everyone’s phones.',
      'Photos you add are checked automatically to keep lists safe for everyone.',
      'A new, faster backend behind the whole app.',
    ],
  },
];

/** The notes for this app: the phone app's, or the web version's. */
export const RELEASE_NOTES: ReleaseNote[] = releaseNotesFor(Platform.OS);
