/**
 * time.ts
 *
 * Friendly wording for how long ago something happened.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Midnight at the start of `date`'s day, in the phone's time zone. */
function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/**
 * How long ago an item was added, for its row on a list (planned feature
 * #121): "Added today", "Added yesterday", "Added 3 days ago", "Added 2 weeks
 * ago", "Added 5 months ago", "Added a year ago", "Added 2 years ago".
 *
 * Counts calendar days in the phone's time zone, so something added late last
 * night reads "yesterday", not "today". A time in the future (a phone clock
 * that is behind) reads "today".
 *
 * @param createdAt When it was added (ISO timestamp), or null.
 * @param now The current time; for tests.
 * @returns The label, or null when `createdAt` is missing or unreadable.
 */
export function addedAgo(createdAt: string | null | undefined, now: Date = new Date()): string | null {
  if (!createdAt) return null;
  const added = new Date(createdAt);
  if (Number.isNaN(added.getTime())) return null;

  // Rounded, because a day with a daylight-saving change isn't 24 hours.
  const days = Math.round((startOfDay(now) - startOfDay(added)) / DAY_MS);
  if (days <= 0) return 'Added today';
  if (days === 1) return 'Added yesterday';
  if (days < 14) return `Added ${days} days ago`;
  if (days < 60) return `Added ${Math.floor(days / 7)} weeks ago`;
  if (days < 365) return `Added ${Math.min(11, Math.floor(days / 30))} months ago`;
  const years = Math.floor(days / 365);
  return years === 1 ? 'Added a year ago' : `Added ${years} years ago`;
}
