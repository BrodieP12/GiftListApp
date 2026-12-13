import { supabase } from '../api/supabase';

/**
 * realtime.ts
 * -----------
 * The one place that opens "load, then reload on every change" Supabase
 * Realtime subscriptions. Every `listen*` method in the services uses
 * `subscribeWithRefetch`, so channel naming, the initial load and cleanup work
 * the same way everywhere.
 */

/** Which database changes should trigger a reload. */
export interface ChangeFilter {
  /** The table to watch, in the `public` schema. */
  table: string;
  /** Which writes to react to; defaults to all of them. */
  event?: 'INSERT' | 'UPDATE' | 'DELETE' | '*';
  /** A PostgREST-style row filter, e.g. `list_id=eq.<id>`. */
  filter?: string;
}

/**
 * Calls `refetch` now and again after every matching change, until the
 * returned function is called.
 *
 * Channel names get a `Date.now()` suffix: Supabase Realtime errors with
 * "cannot add postgres_changes callbacks after subscribe()" if a screen
 * remounts and reuses a channel name before the old subscription is gone.
 * Realtime only delivers changes to rows the user may read (RLS), so an
 * unfiltered table watch never leaks other users' data.
 *
 * @param name - A readable channel prefix, e.g. `items:list:<listId>`.
 * @param changes - The table changes that should trigger a reload.
 * @param refetch - Loads the current data and hands it to the caller. It is
 *   responsible for its own error handling.
 * @returns An unsubscribe function; call it on unmount.
 */
export function subscribeWithRefetch(
  name: string,
  changes: ChangeFilter[],
  refetch: () => void | Promise<void>
): () => void {
  void refetch();

  let channel = supabase.channel(`${name}:${Date.now()}`);
  for (const change of changes) {
    channel = channel.on(
      'postgres_changes',
      { event: change.event ?? '*', schema: 'public', table: change.table, filter: change.filter },
      () => { void refetch(); }
    );
  }
  channel.subscribe();

  return () => { supabase.removeChannel(channel); };
}
