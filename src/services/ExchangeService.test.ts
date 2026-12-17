import { ExchangeService, exchangeIsCurrent, exchangeSubtitle, mapDetails } from './ExchangeService';

jest.mock('../api/supabase', () => ({ supabase: { rpc: jest.fn() } }));
import { supabase } from '../api/supabase';

beforeEach(() => jest.clearAllMocks());

it('says when a code isn’t an exchange, so it can be tried as a list', async () => {
  (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: null });
  await expect(ExchangeService.join(' abc1234 ')).resolves.toBeNull();
  expect(supabase.rpc).toHaveBeenCalledWith('join_exchange', { p_code: 'ABC1234' });
});

it('maps an exchange, with who you got', () => {
  const x = mapDetails({
    id: 'x1', name: 'Santa', budget: '25.00', gift_date: '2026-12-23', organiser_id: 'ana', organiser_name: 'Ana',
    code: 'ABC1234', status: 'drawn', conversation_id: 'c1', my_wish: null,
    members: [{ user_id: 'ana', name: 'Ana', has_wish: true }],
    exclusions: [['a', 'b']],
    match: { user_id: 'cat', name: 'Cat', wish: 'Books' },
  });
  expect(x).toEqual(expect.objectContaining({ budget: 25, status: 'drawn', exclusions: [['a', 'b']] }));
  expect(x.match).toEqual({ userId: 'cat', name: 'Cat', wish: 'Books' });
  expect(x.members[0]).toEqual({ userId: 'ana', name: 'Ana', hasWish: true });
});

it('passes errors on', async () => {
  (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: { message: 'You need at least 3 people to draw names' } });
  await expect(ExchangeService.draw('x1')).rejects.toThrow('at least 3 people');
});

it('describes an exchange and keeps it on My Lists until a week after the day', () => {
  expect(exchangeSubtitle({ giftDate: null, memberCount: 1, budget: null })).toBe('1 person');
  expect(exchangeSubtitle({ giftDate: null, memberCount: 4, budget: 30 })).toBe('4 people · $30 each');
  const today = new Date(2026, 11, 30);
  expect(exchangeIsCurrent({ giftDate: '2026-12-25' }, today)).toBe(true);
  expect(exchangeIsCurrent({ giftDate: '2026-12-20' }, today)).toBe(false);
  expect(exchangeIsCurrent({ giftDate: null }, today)).toBe(true);
});
