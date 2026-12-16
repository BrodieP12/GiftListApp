/**
 * itemPriority.ts
 *
 * Item priority (planned feature #1, migration 020): how much the owner wants
 * an item, shown to the people buying. An item with no priority shows no
 * label; nothing is assumed for it.
 */
import { GiftItem, ItemPriority } from '../types/models';

/** The priorities, most wanted first. */
export const ITEM_PRIORITIES: ItemPriority[] = ['high', 'medium', 'low'];

/** What each priority is called in the app. */
export const PRIORITY_LABELS: Record<ItemPriority, string> = {
  high: 'Must Have',
  medium: 'Would Love',
  low: 'Nice to Have',
};

/** The FontAwesome5 icon shown with each priority. */
export const PRIORITY_ICONS: Record<ItemPriority, string> = {
  high: 'star',
  medium: 'heart',
  low: 'thumbs-up',
};

/** Whether `value` is a priority the database allows. */
export function isItemPriority(value: unknown): value is ItemPriority {
  return value === 'high' || value === 'medium' || value === 'low';
}

/** Sort position of a priority: Must Have first, items with none last. */
export function priorityRank(priority: ItemPriority | null | undefined): number {
  return priority ? ITEM_PRIORITIES.indexOf(priority) : ITEM_PRIORITIES.length;
}

/**
 * `items` ordered by priority, Must Have first and items with no priority
 * last. Items of the same priority keep their order. Returns a new array.
 */
export function sortByPriority<T extends Pick<GiftItem, 'priority'>>(items: T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => priorityRank(a.item.priority) - priorityRank(b.item.priority) || a.index - b.index)
    .map(({ item }) => item);
}
