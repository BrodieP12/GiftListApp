import { supabase } from '../api/supabase';

/**
 * GroupGiftService (#73)
 * ----------------------
 * Group gifts, or "chip in" (migration 028): people giving from a list split
 * an expensive item. Starting one reserves the item for the group and opens
 * its chat; others pledge amounts; the organiser buys it, marks it bought and
 * ticks people off as they settle up. No money moves through the app.
 *
 * The list's owner never sees any of it: the server only answers people
 * giving from the list. People who chipped in see who pledged what; other
 * givers see the total.
 */

export type GroupGiftStatus = 'open' | 'bought';

/** A group gift on a list, as a giver sees it. */
export interface GroupGift {
  id: string;
  itemId: string;
  organiserId: string;
  /** First name, else username. */
  organiserName: string;
  /** What it costs, which the pledges aim for. */
  target: number;
  pledged: number;
  pledgeCount: number;
  status: GroupGiftStatus;
  /** The viewer's own pledge, if they chipped in. */
  myAmount: number | null;
  myPaidAt: string | null;
  /** Its chat, if the viewer is in it. */
  conversationId: string | null;
}

/** One person's pledge (seen by the organiser and people who chipped in). */
export interface Pledge {
  userId: string;
  name: string;
  amount: number;
  paidAt: string | null;
}

const num = (v: unknown) => (v == null ? 0 : Number(v));

const mapGift = (row: any): GroupGift => ({
  id: row.gift_id,
  itemId: row.item_id,
  organiserId: row.organiser_id,
  organiserName: row.organiser_name ?? 'Someone',
  target: num(row.target),
  pledged: num(row.pledged),
  pledgeCount: Number(row.pledge_count ?? 0),
  status: row.status === 'bought' ? 'bought' : 'open',
  myAmount: row.my_amount == null ? null : Number(row.my_amount),
  myPaidAt: row.my_paid_at ?? null,
  conversationId: row.conversation_id ?? null,
});

/** How much is still needed (never below zero). */
export const stillNeeded = (gift: Pick<GroupGift, 'target' | 'pledged'>) =>
  Math.max(0, Math.round((gift.target - gift.pledged) * 100) / 100);

/** How full the bar is, 0 to 1. */
export const pledgedShare = (gift: Pick<GroupGift, 'target' | 'pledged'>) =>
  gift.target > 0 ? Math.min(1, gift.pledged / gift.target) : 0;

/** Money for group gifts: "$80" or "$80.50". */
export const formatAmount = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

/** The line on a list row: "Group gift · $220 of $349", or once bought. */
export const groupGiftLine = (gift: GroupGift) =>
  gift.status === 'bought'
    ? 'Group gift · bought'
    : `Group gift · ${formatAmount(gift.pledged)} of ${formatAmount(gift.target)}`;

async function rpc<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const GroupGiftService = {
  /** The list's group gifts by item id (empty for the owner). */
  async forList(listId: string): Promise<Map<string, GroupGift>> {
    const rows = await rpc<any[]>('group_gifts_for_list', { p_list_id: listId });
    return new Map((rows ?? []).map((row) => {
      const gift = mapGift(row);
      return [gift.itemId, gift];
    }));
  },

  /** Starts one on an item (reserving it for the group), with your own pledge if given. */
  start(itemId: string, target: number, myAmount: number | null): Promise<string> {
    return rpc<string>('start_group_gift', { p_item_id: itemId, p_target: target, p_amount: myAmount });
  },

  /** Pledges or changes your amount; null takes it back. */
  async pledge(giftId: string, amount: number | null): Promise<void> {
    await rpc('pledge_group_gift', { p_gift_id: giftId, p_amount: amount });
  },

  /** Who pledged what (empty unless you organised it or chipped in). */
  async pledges(giftId: string): Promise<Pledge[]> {
    const rows = await rpc<any[]>('group_gift_pledges_for', { p_gift_id: giftId });
    return (rows ?? []).map((r) => ({ userId: r.user_id, name: r.name ?? 'Someone', amount: num(r.amount), paidAt: r.paid_at ?? null }));
  },

  /** Organiser: change what it costs. */
  async setTarget(giftId: string, target: number): Promise<void> {
    await rpc('set_group_gift_target', { p_gift_id: giftId, p_target: target });
  },

  /** Organiser: it's bought; everyone who chipped in is told what they owe. */
  async markBought(giftId: string): Promise<void> {
    await rpc('mark_group_gift_bought', { p_gift_id: giftId });
  },

  /** Organiser: call it off and free the item. */
  async cancel(giftId: string): Promise<void> {
    await rpc('cancel_group_gift', { p_gift_id: giftId });
  },

  /** Organiser: tick someone off as paid. */
  async setPaid(giftId: string, userId: string, paid: boolean): Promise<void> {
    await rpc('set_pledge_paid', { p_gift_id: giftId, p_user_id: userId, p_paid: paid });
  },
};
