import { supabase } from '../api/supabase';

/**
 * ExchangeService (#66)
 * ---------------------
 * Secret Santa, or gift exchanges (migration 029). Someone starts one with a
 * name, budget and gift day; people join with its 7-character code (typed in
 * the same box as list codes); the organiser can keep pairs apart, then
 * draws names. The server draws, so nobody (not even the organiser) can see
 * who anyone else got. Each person can leave a note for whoever draws them.
 * Every exchange has a group chat of everyone in it.
 */

export type ExchangeStatus = 'open' | 'drawn';

/** An exchange in the caller's list of them. */
export interface ExchangeSummary {
  id: string;
  name: string;
  budget: number | null;
  /** "YYYY-MM-DD", if set. */
  giftDate: string | null;
  organiserId: string;
  organiserName: string;
  code: string;
  status: ExchangeStatus;
  memberCount: number;
  conversationId: string | null;
}

export interface ExchangeMember {
  userId: string;
  name: string;
  hasWish: boolean;
}

/** One exchange, as someone in it sees it. */
export interface ExchangeDetails extends Omit<ExchangeSummary, 'memberCount'> {
  myWish: string | null;
  members: ExchangeMember[];
  /** Pairs kept apart (organiser only; empty for everyone else). */
  exclusions: [string, string][];
  /** Who you're getting a gift for, once names are drawn. */
  match: { userId: string; name: string; wish: string | null } | null;
}

export const MAX_EXCHANGE_NAME = 60;
export const MAX_WISH_LENGTH = 300;
export const MIN_TO_DRAW = 3;

const num = (v: unknown) => (v == null ? null : Number(v));

const mapSummary = (r: any): ExchangeSummary => ({
  id: r.id,
  name: r.name ?? '',
  budget: num(r.budget),
  giftDate: r.gift_date ?? null,
  organiserId: r.organiser_id,
  organiserName: r.organiser_name ?? 'Someone',
  code: r.code ?? '',
  status: r.status === 'drawn' ? 'drawn' : 'open',
  memberCount: Number(r.member_count ?? 0),
  conversationId: r.conversation_id ?? null,
});

export const mapDetails = (d: any): ExchangeDetails => ({
  id: d.id,
  name: d.name ?? '',
  budget: num(d.budget),
  giftDate: d.gift_date ?? null,
  organiserId: d.organiser_id,
  organiserName: d.organiser_name ?? 'Someone',
  code: d.code ?? '',
  status: d.status === 'drawn' ? 'drawn' : 'open',
  conversationId: d.conversation_id ?? null,
  myWish: d.my_wish ?? null,
  members: (d.members ?? []).map((m: any) => ({ userId: m.user_id, name: m.name ?? 'Someone', hasWish: !!m.has_wish })),
  exclusions: (d.exclusions ?? []).map((p: any) => [p[0], p[1]] as [string, string]),
  match: d.match ? { userId: d.match.user_id, name: d.match.name ?? 'Someone', wish: d.match.wish ?? null } : null,
});

/** A "YYYY-MM-DD" day as a local date, or null. */
const dayOf = (day: string | null) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day ?? '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
};

/** Money as "$30" or "$30.50". */
export const budgetLabel = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

/** "Dec 23 · 4 people · $30 each". */
export function exchangeSubtitle(x: Pick<ExchangeSummary, 'giftDate' | 'memberCount' | 'budget'>): string {
  const parts: string[] = [];
  const day = dayOf(x.giftDate);
  if (day) parts.push(day.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
  parts.push(x.memberCount === 1 ? '1 person' : `${x.memberCount} people`);
  if (x.budget) parts.push(`${budgetLabel(x.budget)} each`);
  return parts.join(' · ');
}

/** Whether to still show an exchange on My Lists: until a week after its day. */
export function exchangeIsCurrent(x: Pick<ExchangeSummary, 'giftDate'>, today = new Date()): boolean {
  const day = dayOf(x.giftDate);
  if (!day) return true;
  const until = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 7);
  return until >= new Date(today.getFullYear(), today.getMonth(), today.getDate());
}

async function rpc<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const ExchangeService = {
  async mine(): Promise<ExchangeSummary[]> {
    return ((await rpc<any[]>('my_exchanges')) ?? []).map(mapSummary);
  },

  async details(exchangeId: string): Promise<ExchangeDetails> {
    return mapDetails(await rpc('exchange_details', { p_exchange_id: exchangeId }));
  },

  create(name: string, budget: number | null, giftDate: string | null): Promise<string> {
    return rpc<string>('create_exchange', { p_name: name.trim(), p_budget: budget, p_gift_date: giftDate });
  },

  /** Joins the exchange with this code; null if no exchange has it (it may be a list's). */
  async join(code: string): Promise<string | null> {
    return (await rpc<string | null>('join_exchange', { p_code: code.trim().toUpperCase() })) ?? null;
  },

  async leave(exchangeId: string): Promise<void> {
    await rpc('leave_exchange', { p_exchange_id: exchangeId });
  },

  async removeMember(exchangeId: string, userId: string): Promise<void> {
    await rpc('remove_exchange_member', { p_exchange_id: exchangeId, p_user_id: userId });
  },

  async update(exchangeId: string, name: string, budget: number | null, giftDate: string | null): Promise<void> {
    await rpc('update_exchange', { p_exchange_id: exchangeId, p_name: name.trim(), p_budget: budget, p_gift_date: giftDate });
  },

  async setWish(exchangeId: string, wish: string): Promise<void> {
    await rpc('set_exchange_wish', { p_exchange_id: exchangeId, p_wish: wish.trim() });
  },

  async setExclusion(exchangeId: string, a: string, b: string, excluded: boolean): Promise<void> {
    await rpc('set_exchange_exclusion', { p_exchange_id: exchangeId, p_user_a: a, p_user_b: b, p_excluded: excluded });
  },

  async draw(exchangeId: string): Promise<void> {
    await rpc('draw_exchange', { p_exchange_id: exchangeId });
  },

  async remove(exchangeId: string): Promise<void> {
    await rpc('delete_exchange', { p_exchange_id: exchangeId });
  },
};
