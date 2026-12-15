import { adminClient } from './supabase.ts';

/** Storage lists at most this many files per call. */
const PAGE_SIZE = 1000;

/**
 * Deletes every file in a user's folder (`<userId>/...`) of a bucket, except
 * `keepName` if given.
 * @throws {Error} If listing or removing fails.
 */
export async function removeUserFiles(
  db: ReturnType<typeof adminClient>,
  bucket: string,
  userId: string,
  keepName?: string,
): Promise<void> {
  for (;;) {
    const { data: files, error } = await db.storage.from(bucket).list(userId, { limit: PAGE_SIZE });
    if (error) throw error;
    const doomed = (files ?? []).filter((f) => f.name !== keepName).map((f) => `${userId}/${f.name}`);
    if (doomed.length === 0) return;
    const { error: removeError } = await db.storage.from(bucket).remove(doomed);
    if (removeError) throw removeError;
    if ((files ?? []).length < PAGE_SIZE) return;
  }
}
