import { GiftItem, GiftList, UserProfile } from '../types/models';
import { isItemPriority } from '../constants/itemPriority';

/**
 * mappers.ts
 * ----------
 * Converts raw database rows (snake_case) into the camelCase models the UI
 * uses. Shared by every service so a column is mapped the same way
 * everywhere.
 */

/**
 * Maps a public profile row (`profiles`, or a `get_public_profiles` /
 * `find_profile` / `get_conversation_other_participants` result) to the
 * reduced, public-safe `UserProfile`: no private or legal fields.
 */
export function mapRowToProfile(row: any): UserProfile {
  return {
    id: row.id,
    email: row.email ?? '',
    displayName: row.display_name ?? '',
    givenName: row.given_name ?? '',
    familyName: row.family_name ?? '',
    photoURL: row.photo_url ?? null,
    preferredRetailers: Array.isArray(row.preferred_retailers) ? row.preferred_retailers : undefined,
  };
}

/** Maps a `lists` row to a `GiftList`. */
export function mapRowToList(row: any): GiftList {
  return {
    id: row.id,
    ownerId: row.owner_id,
    title: row.title,
    isPrivate: row.is_private,
    isArchived: Boolean(row.is_archived),
    archivedAt: row.archived_at ?? null,
    shareCode: row.share_code ?? null,
    inheritStorePreferences: row.inherit_store_preferences ?? true,
    preferredRetailers: Array.isArray(row.preferred_retailers) ? row.preferred_retailers : null,
    autoRefineDetails: typeof row.auto_refine_details === 'boolean' ? row.auto_refine_details : null,
    coverPhotoUrl: row.cover_photo_url ?? null,
    occasionKind: row.occasion_kind ?? null,
    occasionDate: row.occasion_date ?? null,
    occasionRepeats: row.occasion_repeats === true,
    occasionReminders: row.occasion_reminders !== false,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

/** Maps an `items` row to a `GiftItem`. */
export function mapRowToItem(row: any): GiftItem {
  return {
    id: row.id,
    listId: row.list_id,
    name: row.name,
    description: row.description ?? undefined,
    price: row.price ?? null,
    imageUri: row.image_uri ?? null,
    // image_urls arrives with migration 017; before it, the one photo.
    imageUris: Array.isArray(row.image_urls) && row.image_urls.length > 0
      ? row.image_urls
      : row.image_uri ? [row.image_uri] : [],
    url: row.url ?? null,
    substitutions: row.substitutions ?? false,
    // priority and tags arrive with migration 020.
    priority: isItemPriority(row.priority) ? row.priority : null,
    tags: Array.isArray(row.tags) ? row.tags : [],
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}
