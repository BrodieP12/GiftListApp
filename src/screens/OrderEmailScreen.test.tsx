import React from 'react';
import { Alert, Linking, Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { OrderEmailScreen } from './OrderEmailScreen';

const mockUser: { uid: string; minorProtection?: { isMinor: boolean } } = { uid: 'me' };
jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@react-navigation/native', () => {
  const React = jest.requireActual('react');
  return {
    useNavigation: () => ({ navigate: jest.fn() }),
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
    OrderTrackingService: { status: jest.fn(), enable: jest.fn(async () => 'x'), disable: jest.fn(async () => {}) },
  };
});
const { OrderTrackingService, GMAIL_ORDER_FILTER } = jest.requireMock('../services/OrderTrackingService');
const Clipboard = jest.requireMock('expo-clipboard');

const on = { token: 't', address: 'orders-t@gifttrack.app', gmailCode: '123456789', gmailLink: null, lastEmailAt: null, ordersLast30Days: 4 };

const mounted: renderer.ReactTestRenderer[] = [];
afterEach(() => mounted.splice(0).forEach((tree) => act(() => tree.unmount())));
beforeEach(() => {
  jest.clearAllMocks();
  delete mockUser.minorProtection;
});

async function render() {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<OrderEmailScreen />); });
  await act(async () => { await Promise.resolve(); });
  mounted.push(tree);
  return tree;
}
const texts = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAll((n) => n.type === Text).map((n) => [].concat(n.props.children).join(''));
const press = async (tree: renderer.ReactTestRenderer, id: string) =>
  act(async () => { await tree.root.find((n) => n.props.testID === id && n.props.onPress).props.onPress(); });

it('turns it on', async () => {
  OrderTrackingService.status.mockResolvedValueOnce(null).mockResolvedValueOnce(on);
  const tree = await render();
  expect(texts(tree)).toContain('Track orders from email');
  await press(tree, 'order-email-turn-on');
  expect(OrderTrackingService.enable).toHaveBeenCalled();
  expect(texts(tree)).toContain('orders-t@gifttrack.app');
});

it('shows the address, Gmail’s code and the filter to copy', async () => {
  OrderTrackingService.status.mockResolvedValue(on);
  const tree = await render();
  expect(texts(tree)).toEqual(expect.arrayContaining(['Confirm forwarding in Gmail', '123456789', '4 in the last 30 days']));
  await press(tree, 'order-email-copy-address');
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith('orders-t@gifttrack.app');
  expect(texts(tree)).toContain('Copied');
  await press(tree, 'order-email-copy-filter');
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith(GMAIL_ORDER_FILTER);
});

it('opens Gmail’s confirmation link when the email had one', async () => {
  const link = 'https://mail-settings.google.com/mail/vf-%5BANGjdJ%5D-AbC12';
  OrderTrackingService.status.mockResolvedValue({ ...on, gmailCode: null, gmailLink: link });
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const tree = await render();
  expect(texts(tree)).toContain('Confirm in Gmail');
  expect(texts(tree)).not.toContain('123456789');
  await press(tree, 'order-email-gmail-link');
  expect(open).toHaveBeenCalledWith(link);
  open.mockRestore();
});

it('turns it off after asking', async () => {
  OrderTrackingService.status.mockResolvedValue(on);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const tree = await render();
  await press(tree, 'order-email-turn-off');
  const buttons = alert.mock.calls[0][2] as { text: string; onPress?: () => Promise<void> }[];
  await act(async () => { await buttons.find(b => b.text === 'Turn off and delete')!.onPress!(); });
  expect(OrderTrackingService.disable).toHaveBeenCalled();
  expect(texts(tree)).toContain('Get my forwarding address');
  alert.mockRestore();
});

it('isn’t available to under-13 accounts', async () => {
  mockUser.minorProtection = { isMinor: true };
  const tree = await render();
  expect(texts(tree)).toContain('Order tracking from email isn’t available on this account.');
  expect(OrderTrackingService.status).not.toHaveBeenCalled();
});
