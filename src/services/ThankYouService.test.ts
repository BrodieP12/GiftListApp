import { ThankYouService, NOT_YET, fillPhrase } from './ThankYouService';

jest.mock('../api/supabase', () => ({ supabase: { from: jest.fn(), rpc: jest.fn() } }));
import { supabase } from '../api/supabase';

beforeEach(() => jest.clearAllMocks());

it('maps who gave what', async () => {
  (supabase.rpc as jest.Mock).mockResolvedValue({
    data: [{ item_id: 'i1', item_name: 'Bike', image_uri: null, giver_id: 'jo', giver_name: 'Jo', occasion_on: '2026-12-25', thanked_at: null, message: null }],
    error: null,
  });
  const gifts = await ThankYouService.getGiftGivers('l1');
  expect(supabase.rpc).toHaveBeenCalledWith('get_gift_givers', { p_list_id: 'l1' });
  expect(gifts).toEqual([{ itemId: 'i1', itemName: 'Bike', imageUri: null, giverId: 'jo', giverName: 'Jo', occasionOn: '2026-12-25', thankedAt: null, message: null }]);
});

it('says when it is still a surprise', async () => {
  (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: { message: 'Gifts are shown after the day' } });
  await expect(ThankYouService.getGiftGivers('l1')).rejects.toThrow(NOT_YET);
});

it('sends a trimmed thank-you and returns the chat it went into', async () => {
  (supabase.rpc as jest.Mock).mockResolvedValue({ data: 'c1', error: null });
  await expect(ThankYouService.sendThankYou('l1', 'i1', '  Thanks!  ')).resolves.toBe('c1');
  expect(supabase.rpc).toHaveBeenCalledWith('send_thank_you', { p_list_id: 'l1', p_item_id: 'i1', p_message: 'Thanks!' });
});

it('adds a gift that wasn’t on the list', async () => {
  const single = jest.fn().mockResolvedValue({
    data: { id: 'g1', description: 'Socks', giver_name: 'Gran', occasion_on: '2026-12-25', thanked_at: null }, error: null,
  });
  const insert = jest.fn(() => ({ select: () => ({ single }) }));
  (supabase.from as jest.Mock).mockReturnValue({ insert });
  const gift = await ThankYouService.addOtherGift('l1', 'me', '2026-12-25', ' Socks ', ' Gran ');
  expect(insert).toHaveBeenCalledWith({ list_id: 'l1', owner_id: 'me', occasion_on: '2026-12-25', description: 'Socks', giver_name: 'Gran' });
  expect(gift).toEqual({ id: 'g1', description: 'Socks', giverName: 'Gran', occasionOn: '2026-12-25', thankedAt: null });
});

it('fills in the gift’s name in quick phrases', () => {
  expect(fillPhrase('Thank you so much for the {{item}}!', 'bike')).toBe('Thank you so much for the bike!');
});

it('gives a giver their own past gifts, with no answer as null', async () => {
  (supabase.rpc as jest.Mock).mockResolvedValue({
    data: [{ item_id: 'i1', item_name: 'Bike', shared: null }, { item_id: 'i2', item_name: 'Mug', shared: false }], error: null,
  });
  await expect(ThankYouService.getMyPastGifts('l1')).resolves.toEqual([
    { itemId: 'i1', itemName: 'Bike', shared: null }, { itemId: 'i2', itemName: 'Mug', shared: false },
  ]);
  expect(supabase.rpc).toHaveBeenCalledWith('get_my_past_gifts', { p_list_id: 'l1' });
});

it('saves whether to tell the owner', async () => {
  (supabase.rpc as jest.Mock).mockResolvedValue({ error: null });
  await ThankYouService.setGiftShared('i1', false);
  expect(supabase.rpc).toHaveBeenCalledWith('set_gift_shared', { p_item_id: 'i1', p_shared: false });
});
