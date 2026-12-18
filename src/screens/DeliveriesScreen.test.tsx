import React from 'react';
import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { DeliveriesScreen } from './DeliveriesScreen';

const mockNavigate = jest.fn();
const mockUser: { uid: string; minorProtection?: { isMinor: boolean } } = { uid: 'me' };
jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('@react-navigation/native', () => {
  const React = jest.requireActual('react');
  return {
    useNavigation: () => ({ navigate: mockNavigate, setOptions: jest.fn() }),
    useFocusEffect: (cb: () => void) => React.useEffect(cb, [cb]),
  };
});
jest.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
jest.mock('../utils/url', () => ({ openItemLink: jest.fn() }));
jest.mock('../services/OrderTrackingService', () => {
  const actual = jest.requireActual('../services/OrderTrackingService');
  return {
    ...actual,
    OrderTrackingService: {
      status: jest.fn(), deliveries: jest.fn(), link: jest.fn(async () => {}), dismiss: jest.fn(async () => {}),
      removeOrder: jest.fn(),
    },
  };
});
const { OrderTrackingService } = jest.requireMock('../services/OrderTrackingService');

const status = { token: 't', address: 'orders-t@gifttrack.app', gmailCode: null, gmailLink: null, lastEmailAt: null, ordersLast30Days: 2 };
const gift = { itemId: 'i1', name: 'Red road bike', listId: 'l1', listTitle: 'Sam’s 30th', ownerId: 'sam', forName: 'Sam', stage: 'bought' };
const order = (over: object) => ({
  id: 'o1', retailer: 'Walmart', orderNumber: '2000137', status: 'shipped', carrier: 'FedEx', trackingNumber: null,
  trackingUrl: 'https://fedex.example/1', orderedOn: null, expectedOn: null, deliveredAt: null, updatedAt: new Date().toISOString(),
  items: [], ...over,
});

const mounted: renderer.ReactTestRenderer[] = [];
afterEach(() => mounted.splice(0).forEach((tree) => act(() => tree.unmount())));
beforeEach(() => {
  jest.clearAllMocks();
  delete mockUser.minorProtection;
});

async function render() {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<DeliveriesScreen />); });
  await act(async () => { await Promise.resolve(); });
  mounted.push(tree);
  return tree;
}
const texts = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAll((n) => n.type === Text).map((n) => [].concat(n.props.children).join(''));
const press = async (tree: renderer.ReactTestRenderer, id: string) =>
  act(async () => { await tree.root.find((n) => n.props.testID === id && n.props.onPress).props.onPress(); });

it('offers setup while it’s off', async () => {
  OrderTrackingService.status.mockResolvedValue(null);
  const tree = await render();
  expect(texts(tree)).toContain('See when your gifts arrive');
  await press(tree, 'deliveries-set-up');
  expect(mockNavigate).toHaveBeenCalledWith('OrderEmail');
  expect(OrderTrackingService.deliveries).not.toHaveBeenCalled();
});

it('isn’t available to under-13 accounts', async () => {
  mockUser.minorProtection = { isMinor: true };
  const tree = await render();
  expect(texts(tree)).toContain('Deliveries aren’t available on this account.');
  expect(OrderTrackingService.status).not.toHaveBeenCalled();
});

it('shows gifts on the way and delivered, with who they’re for', async () => {
  OrderTrackingService.status.mockResolvedValue(status);
  OrderTrackingService.deliveries.mockResolvedValue({
    orders: [
      order({ items: [{ id: 'a', name: 'Schwinn bike', price: 249.99, quantity: 1, match: 'linked', gift }] }),
      order({ id: 'o2', retailer: 'Amazon', status: 'delivered', deliveredAt: new Date().toISOString(),
        items: [{ id: 'b', name: 'Socks', price: 12, quantity: 1, match: 'linked', gift: { ...gift, itemId: 'i2', name: 'Wool socks' } }] }),
    ],
    gifts: [],
  });
  const tree = await render();
  const all = texts(tree);
  expect(all).toEqual(expect.arrayContaining(['On the way', 'Red road bike', 'for Sam’s 30th · Walmart', 'Track on FedEx', 'Delivered', 'Wool socks']));
});

it('asks about an order that may include a gift, and confirms it', async () => {
  OrderTrackingService.status.mockResolvedValue(status);
  OrderTrackingService.deliveries.mockResolvedValue({
    orders: [order({ id: 'o3', retailer: 'Target', items: [
      { id: 'c', name: 'Headphones', price: 169.99, quantity: 1, match: 'suggested', gift: { ...gift, itemId: 'i3', name: 'Wireless headphones' } },
      { id: 'd', name: 'Phone case', price: 19.99, quantity: 1, match: 'none', gift: null },
    ] })],
    gifts: [{ itemId: 'i4', name: 'Lamp', price: 40, listTitle: 'Home', forName: 'Mum' }],
  });
  const tree = await render();
  expect(texts(tree)).toContain('Is this order a gift?');
  await press(tree, 'deliveries-look-o3');
  expect(texts(tree)).toEqual(expect.arrayContaining(['Looks like Wireless headphones on Sam’s 30th', 'Not matched to a gift']));
  await press(tree, 'order-item-yes-c');
  expect(OrderTrackingService.link).toHaveBeenCalledWith('c', 'i3');
  await press(tree, 'order-item-pick-d');
  await press(tree, 'order-pick-i4');
  expect(OrderTrackingService.link).toHaveBeenCalledWith('d', 'i4');
  expect(OrderTrackingService.deliveries).toHaveBeenCalledTimes(3);
});

it('says where to forward emails when there are none yet', async () => {
  OrderTrackingService.status.mockResolvedValue(status);
  OrderTrackingService.deliveries.mockResolvedValue({ orders: [], gifts: [] });
  const tree = await render();
  expect(texts(tree)).toContain('Forward an order email to orders-t@gifttrack.app');
});
