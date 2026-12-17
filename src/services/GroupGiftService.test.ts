import { GroupGiftService, groupGiftLine, stillNeeded, pledgedShare, formatAmount } from './GroupGiftService';

jest.mock('../api/supabase', () => ({ supabase: { rpc: jest.fn() } }));
import { supabase } from '../api/supabase';

beforeEach(() => jest.clearAllMocks());

it('maps a list’s group gifts by item', async () => {
  (supabase.rpc as jest.Mock).mockResolvedValue({
    data: [{ gift_id: 'g1', item_id: 'i1', organiser_id: 'mum', organiser_name: 'Mum', target: '349.00', pledged: '220.00',
             pledge_count: 2, status: 'open', my_amount: null, my_paid_at: null, conversation_id: null }],
    error: null,
  });
  const gifts = await GroupGiftService.forList('l1');
  expect(supabase.rpc).toHaveBeenCalledWith('group_gifts_for_list', { p_list_id: 'l1' });
  expect(gifts.get('i1')).toEqual(expect.objectContaining({ id: 'g1', target: 349, pledged: 220, myAmount: null, status: 'open' }));
});

it('passes errors on', async () => {
  (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: { message: 'Someone has already reserved this' } });
  await expect(GroupGiftService.start('i1', 100, null)).rejects.toThrow('Someone has already reserved this');
});

it('takes a pledge back with null', async () => {
  (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: null });
  await GroupGiftService.pledge('g1', null);
  expect(supabase.rpc).toHaveBeenCalledWith('pledge_group_gift', { p_gift_id: 'g1', p_amount: null });
});

it('works out what’s left and the row’s line', () => {
  const gift = { target: 349, pledged: 220 };
  expect(stillNeeded(gift)).toBe(129);
  expect(stillNeeded({ target: 100, pledged: 120 })).toBe(0);
  expect(pledgedShare({ target: 100, pledged: 120 })).toBe(1);
  expect(formatAmount(80)).toBe('$80');
  expect(formatAmount(80.5)).toBe('$80.50');
  expect(groupGiftLine({ ...gift, status: 'open' } as any)).toBe('Group gift · $220 of $349');
  expect(groupGiftLine({ ...gift, status: 'bought' } as any)).toBe('Group gift · bought');
});
