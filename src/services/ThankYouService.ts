import { supabase } from '../api/supabase';

/**
 * ThankYouService (#18)
 * ---------------------
 * After a list's occasion, its owner can see who gave what, tick off
 * thank-yous and send one (migration 027). Until the day, claims stay hidden
 * exactly as before: the server refuses with "Gifts are shown after the day",
 * and anything claimed after the day stays hidden for next time.
 *
 * After the day, each giver decides whether the owner learns what they gave
 * (migration 036). The owner only gets the gifts people chose to share, and
 * is never told that something is being kept from them.
 *
 * Gifts that weren't on the list (Gran's socks) are the owner's own rows in
 * `gift_thanks`, with a description and who they were from.
 */

/** A gift from the list, now that the day has come and its giver chose to share it. */
export interface GiftGiver {
  itemId: string;
  itemName: string;
  imageUri: string | null;
  giverId: string;
  /** First name if they gave one, else their username. */
  giverName: string;
  /** The occasion this is for ("YYYY-MM-DD"). */
  occasionOn: string;
  thankedAt: string | null;
  /** The thank-you sent, if one was. */
  message: string | null;
}

/** A gift that wasn't on the list. */
export interface OtherGift {
  id: string;
  description: string;
  giverName: string;
  occasionOn: string;
  thankedAt: string | null;
}

/** One of the signed-in giver's own gifts, once the day is over (migration 036). */
export interface PastGift {
  itemId: string;
  itemName: string;
  /** Whether the list's owner is told it was from them; null until they choose (so not told). */
  shared: boolean | null;
}

/** The server's refusal before the day. */
export const NOT_YET = 'Gifts are shown after the day';

/** The most a thank-you message can be (matches migration 027). */
export const MAX_THANK_YOU_LENGTH = 1000;

/** Ready-made openings for a thank-you, which the owner can then change. */
export const THANK_YOU_PHRASES = [
  'Thank you so much for the {{item}}!',
  'I love the {{item}}, thank you!',
  'Thank you, that was so thoughtful.',
] as const;

/** A phrase with the gift's name filled in. */
export const fillPhrase = (phrase: string, itemName: string) => phrase.replace('{{item}}', itemName.trim() || 'gift');

const mapGiver = (row: any): GiftGiver => ({
  itemId: row.item_id,
  itemName: row.item_name ?? '',
  imageUri: row.image_uri ?? null,
  giverId: row.giver_id,
  giverName: row.giver_name ?? 'Someone',
  occasionOn: row.occasion_on,
  thankedAt: row.thanked_at ?? null,
  message: row.message ?? null,
});

const mapOther = (row: any): OtherGift => ({
  id: row.id,
  description: row.description ?? '',
  giverName: row.giver_name ?? '',
  occasionOn: row.occasion_on,
  thankedAt: row.thanked_at ?? null,
});

export const ThankYouService = {
  /** Who gave what on the list's last occasion. Throws `NOT_YET` before the day. */
  async getGiftGivers(listId: string): Promise<GiftGiver[]> {
    const { data, error } = await supabase.rpc('get_gift_givers', { p_list_id: listId });
    if (error) throw new Error(error.message?.includes(NOT_YET) ? NOT_YET : error.message);
    return (data ?? []).map(mapGiver);
  },

  /** Ticks or unticks a gift from the list as thanked. */
  async setThanked(listId: string, itemId: string, thanked: boolean): Promise<void> {
    const { error } = await supabase.rpc('set_gift_thanked', { p_list_id: listId, p_item_id: itemId, p_thanked: thanked });
    if (error) throw new Error(error.message);
  },

  /**
   * Ticks the gift and sends its giver `message`: into your chat if you are
   * friends (returns that chat), otherwise as a notification (returns null).
   */
  async sendThankYou(listId: string, itemId: string, message: string): Promise<string | null> {
    const { data, error } = await supabase.rpc('send_thank_you', { p_list_id: listId, p_item_id: itemId, p_message: message.trim() });
    if (error) throw new Error(error.message);
    return (data as string | null) ?? null;
  },

  /** Gifts that weren't on the list, for one occasion. */
  async getOtherGifts(listId: string, occasionOn: string): Promise<OtherGift[]> {
    const { data, error } = await supabase
      .from('gift_thanks')
      .select('id, description, giver_name, occasion_on, thanked_at')
      .eq('list_id', listId)
      .eq('occasion_on', occasionOn)
      .is('item_id', null)
      .order('created_at', { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []).map(mapOther);
  },

  /** Adds a gift that wasn't on the list. */
  async addOtherGift(listId: string, ownerId: string, occasionOn: string, description: string, giverName: string): Promise<OtherGift> {
    const { data, error } = await supabase
      .from('gift_thanks')
      .insert({
        list_id: listId,
        owner_id: ownerId,
        occasion_on: occasionOn,
        description: description.trim(),
        giver_name: giverName.trim(),
      })
      .select('id, description, giver_name, occasion_on, thanked_at')
      .single();
    if (error) throw new Error(error.message);
    return mapOther(data);
  },

  /** Ticks or unticks a gift that wasn't on the list. */
  async setOtherThanked(id: string, thanked: boolean): Promise<void> {
    const { error } = await supabase
      .from('gift_thanks')
      .update({ thanked_at: thanked ? new Date().toISOString() : null })
      .eq('id', id);
    if (error) throw new Error(error.message);
  },

  /** Removes a gift that wasn't on the list. */
  async removeOtherGift(id: string): Promise<void> {
    const { error } = await supabase.from('gift_thanks').delete().eq('id', id);
    if (error) throw new Error(error.message);
  },

  /** The signed-in giver's gifts on a list whose day is over; empty before then. */
  async getMyPastGifts(listId: string): Promise<PastGift[]> {
    const { data, error } = await supabase.rpc('get_my_past_gifts', { p_list_id: listId });
    if (error) throw new Error(error.message);
    return (data ?? []).map((row: any) => ({ itemId: row.item_id, itemName: row.item_name ?? '', shared: row.shared ?? null }));
  },

  /** The giver's answer for one gift: tell the list's owner, or keep it secret. */
  async setGiftShared(itemId: string, shared: boolean): Promise<void> {
    const { error } = await supabase.rpc('set_gift_shared', { p_item_id: itemId, p_shared: shared });
    if (error) throw new Error(error.message);
  },
};
