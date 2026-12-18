import {
  arrivalLine, dayLabel, forwardingAddress, giftItems, mapDeliveries, mapGiftOrder, mapStatus, needsALook,
  OrderTrackingService, trackingStep,
} from './OrderTrackingService';

jest.mock('../api/supabase', () => ({ supabase: { rpc: jest.fn() } }));
import { supabase } from '../api/supabase';

beforeEach(() => jest.clearAllMocks());

it('builds the forwarding address from the token', async () => {
  expect(forwardingAddress('k7q2m9xd4p3a')).toBe('orders-k7q2m9xd4p3a@gifttrack.app');
  (supabase.rpc as jest.Mock).mockResolvedValue({ data: 'k7q2m9xd4p3a', error: null });
  await expect(OrderTrackingService.enable()).resolves.toBe('orders-k7q2m9xd4p3a@gifttrack.app');
  expect(supabase.rpc).toHaveBeenCalledWith('enable_order_tracking', undefined);
});

it('maps the status, and nothing when it is off', () => {
  expect(mapStatus(null)).toBeNull();
  expect(mapStatus({ token: 'abc', gmail_code: '123456789', last_email_at: null, orders_30_days: '4' })).toEqual({
    token: 'abc', address: 'orders-abc@gifttrack.app', gmailCode: '123456789', gmailLink: null, lastEmailAt: null, ordersLast30Days: 4,
  });
});

it('maps deliveries with each item’s gift', () => {
  const d = mapDeliveries({
    orders: [{
      id: 'o1', retailer: 'Walmart', order_number: '2000137', status: 'shipped', carrier: 'FedEx', tracking_number: '77',
      tracking_url: null, ordered_on: '2026-12-16', expected_on: '2026-12-19', delivered_at: null, updated_at: 'x',
      items: [
        { id: 'a', name: 'Bike', price: '249.99', quantity: 1, match: 'linked',
          gift: { item_id: 'i1', name: 'Red road bike', list_id: 'l1', list_title: 'Sam’s 30th', owner_id: 'sam', for_name: 'Sam', stage: 'bought' } },
        { id: 'b', name: 'Case', price: null, quantity: 2, match: 'suggested', gift: null },
      ],
    }],
    gifts: [{ item_id: 'i2', name: 'Lamp', price: '40', list_title: 'Home', for_name: 'Mum' }],
  });
  expect(d.orders[0].items[0]).toEqual(expect.objectContaining({ price: 249.99, gift: expect.objectContaining({ forName: 'Sam', stage: 'bought' }) }));
  expect(giftItems(d.orders[0]).map(i => i.id)).toEqual(['a']);
  expect(needsALook(d.orders[0])).toBe(true);
  expect(d.gifts).toEqual([{ itemId: 'i2', name: 'Lamp', price: 40, listTitle: 'Home', forName: 'Mum' }]);
  expect(mapGiftOrder(null)).toBeNull();
});

it('says when it arrives', () => {
  const today = new Date(2026, 11, 17);
  expect(dayLabel('2026-12-17', today)).toBe('Today');
  expect(dayLabel('2026-12-18', today)).toBe('Tomorrow');
  expect(arrivalLine({ status: 'shipped', expectedOn: '2026-12-18', deliveredAt: null }, today)).toBe('Arrives tomorrow');
  expect(arrivalLine({ status: 'shipped', expectedOn: '2026-12-19', deliveredAt: null }, today)).toMatch(/^Arrives .*Dec 19/);
  expect(arrivalLine({ status: 'ordered', expectedOn: null, deliveredAt: null }, today)).toBeNull();
  expect(arrivalLine({ status: 'delivered', expectedOn: null, deliveredAt: '2026-12-15T12:00:00Z' }, today)).toMatch(/^Delivered Dec 1[45]/);
  expect(trackingStep('shipped')).toBe(0);
  expect(trackingStep('out_for_delivery')).toBe(1);
  expect(trackingStep('delivered')).toBe(2);
});

it('passes errors on', async () => {
  (supabase.rpc as jest.Mock).mockResolvedValue({ data: null, error: { message: 'not your claim' } });
  await expect(OrderTrackingService.link('oi', 'i1')).rejects.toThrow('not your claim');
  expect(supabase.rpc).toHaveBeenCalledWith('link_order_item', { p_order_item_id: 'oi', p_item_id: 'i1' });
});
