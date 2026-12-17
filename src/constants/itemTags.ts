/**
 * itemTags.ts
 *
 * Item tags (planned feature #8, migration 020): short labels such as
 * "Books" that the owner puts on items, so anyone looking at the list can
 * filter it. The owner picks from the presets or types their own.
 *
 * The limits match the database's (`item_tags_are_valid`): at most
 * MAX_ITEM_TAGS per item, each 1 to MAX_TAG_LENGTH characters with no spaces
 * at either end, and no repeats ignoring case.
 */
import { GiftItem } from '../types/models';

/** Most tags an item can have. */
export const MAX_ITEM_TAGS = 10;
/** Longest a tag can be. */
export const MAX_TAG_LENGTH = 30;

/** Tags offered on the item form. */
export const PRESET_TAGS = [
  'Tech',
  'Clothing',
  'Books',
  'Games',
  'Toys',
  'Home',
  'Kitchen',
  'Beauty',
  'Sports',
  'Outdoors',
  'Music',
  'Art & Crafts',
  'Experiences',
  'Jewellery',
];

/**
 * A typed tag as it is saved: spaces at the ends removed, runs of spaces
 * made one, and cut to MAX_TAG_LENGTH. Empty if nothing is left.
 */
export function cleanTag(input: string): string {
  return input.trim().replace(/\s+/g, ' ').slice(0, MAX_TAG_LENGTH).trim();
}

/** Whether `tags` holds `tag`, ignoring case. */
export function hasTag(tags: string[], tag: string): boolean {
  const wanted = tag.toLowerCase();
  return tags.some((t) => t.toLowerCase() === wanted);
}

/** Whether `tag` is one of the presets, ignoring case. */
export function isPresetTag(tag: string): boolean {
  return hasTag(PRESET_TAGS, tag);
}

/**
 * `tags` with `tag` added at the end. Unchanged if it's empty after cleaning,
 * already there (ignoring case), or the item already has MAX_ITEM_TAGS.
 */
export function addTag(tags: string[], tag: string): string[] {
  const cleaned = cleanTag(tag);
  if (!cleaned || hasTag(tags, cleaned) || tags.length >= MAX_ITEM_TAGS) return tags;
  return [...tags, cleaned];
}

/** `tags` without `tag` (ignoring case). */
export function removeTag(tags: string[], tag: string): string[] {
  const unwanted = tag.toLowerCase();
  return tags.filter((t) => t.toLowerCase() !== unwanted);
}

/** Most of someone's own tags offered on the item form, besides the presets. */
export const MAX_SAVED_TAGS = 20;

/**
 * The tags to offer on the item form: the owner's own tags from their other
 * items (most used first, at most MAX_SAVED_TAGS), then the presets, then
 * any other tag this item already has. No repeats, ignoring case.
 */
export function tagChoices(savedTags: string[], itemTags: string[]): string[] {
  const choices: string[] = [];
  const add = (tag: string) => {
    if (!hasTag(choices, tag)) choices.push(tag);
  };
  savedTags.filter((tag) => !isPresetTag(tag)).slice(0, MAX_SAVED_TAGS).forEach(add);
  PRESET_TAGS.forEach(add);
  itemTags.forEach(add);
  return choices;
}

/**
 * The tags used on `items`, for the list's filter bar: the most used first,
 * then A to Z. Tags that differ only in case count as one, spelled as first
 * seen.
 */
export function tagsInUse(items: Pick<GiftItem, 'tags'>[]): string[] {
  const counts = new Map<string, { tag: string; count: number }>();
  for (const item of items) {
    for (const tag of item.tags ?? []) {
      const key = tag.toLowerCase();
      const entry = counts.get(key);
      if (entry) entry.count += 1;
      else counts.set(key, { tag, count: 1 });
    }
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    .map(({ tag }) => tag);
}
