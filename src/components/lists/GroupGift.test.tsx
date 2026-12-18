import React from 'react';
import { Alert, Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { GroupGiftCard, GoInTogether } from './GroupGift';
import { GiftItemRow } from './GiftItemRow';
import { GroupGift } from '../../services/GroupGiftService';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('react-native-gesture-handler', () => {
  const { View } = jest.requireActual('react-native');
  return { Swipeable: View };
});
jest.mock('../common/RetailerIcon', () => ({ RetailerIcon: () => null }));
jest.mock('../../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
jest.mock('../../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../../services/GroupGiftService', () => {
  const actual = jest.requireActual('../../services/GroupGiftService');
  return {
    ...actual,
    GroupGiftService: {
      start: jest.fn(async () => 'g1'),
      pledge: jest.fn(async () => {}),
      pledges: jest.fn(async () => []),
      setTarget: jest.fn(async () => {}),
      markBought: jest.fn(async () => {}),
      cancel: jest.fn(async () => {}),
      setPaid: jest.fn(async () => {}),
    },
  };
});
const { GroupGiftService } = jest.requireMock('../../services/GroupGiftService');

const gift = (extra: Partial<GroupGift> = {}): GroupGift => ({
  id: 'g1', itemId: 'i1', organiserId: 'mum', organiserName: 'Mum', target: 349, pledged: 220,
  pledgeCount: 2, status: 'open', myAmount: null, myPaidAt: null, conversationId: null, ...extra,
});

const mounted: renderer.ReactTestRenderer[] = [];
afterEach(() => mounted.splice(0).forEach((t) => act(() => t.unmount())));
async function render(el: React.ReactElement) {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(el); });
  mounted.push(tree);
  return tree;
}
const texts = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAll((n) => n.type === Text).map((n) => [].concat(n.props.children).flat().join(''));
const press = (tree: renderer.ReactTestRenderer, id: string) =>
  tree.root.find((n) => n.props.testID === id && n.props.onPress).props.onPress();
const type = (tree: renderer.ReactTestRenderer, id: string, value: string) =>
  tree.root.find((n) => n.props.testID === id && n.props.onChangeText).props.onChangeText(value);
const has = (tree: renderer.ReactTestRenderer, id: string) => tree.root.findAll((n) => n.props.testID === id).length > 0;

beforeEach(() => jest.clearAllMocks());

describe('GroupGiftCard', () => {
  it('shows other givers the total, and lets them chip in', async () => {
    const changed = jest.fn();
    const tree = await render(<GroupGiftCard gift={gift()} currentUserId="kim" onChanged={changed} />);
    expect(texts(tree).join(' ')).toContain('Organised by Mum');
    expect(texts(tree).join(' ')).toContain('$220 of $349');
    expect(texts(tree)).toContain(' · 2 people · $129 to go');
    expect(GroupGiftService.pledges).not.toHaveBeenCalled();
    expect(has(tree, 'group-gift-mark-bought')).toBe(false);

    act(() => press(tree, 'group-gift-chip-in'));
    act(() => press(tree, 'amount-quick-129'));
    await act(async () => press(tree, 'amount-confirm'));
    expect(GroupGiftService.pledge).toHaveBeenCalledWith('g1', 129);
    expect(changed).toHaveBeenCalled();
  });

  it('shows people who chipped in who pledged what, and the chat', async () => {
    GroupGiftService.pledges.mockResolvedValue([
      { userId: 'mum', name: 'Mum', amount: 140, paidAt: null },
      { userId: 'kim', name: 'Kim', amount: 80, paidAt: null },
    ]);
    const openChat = jest.fn();
    const tree = await render(
      <GroupGiftCard gift={gift({ myAmount: 80, conversationId: 'c9' })} currentUserId="kim" onChanged={jest.fn()} onOpenChat={openChat} />
    );
    expect(texts(tree)).toEqual(expect.arrayContaining(['Mum', 'You', '$140', '$80', 'Your share: $80 · Change']));
    act(() => press(tree, 'group-gift-chat'));
    expect(openChat).toHaveBeenCalledWith('c9');
  });

  it('lets the organiser mark it bought after confirming', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.[1].onPress?.());
    const tree = await render(<GroupGiftCard gift={gift({ myAmount: 140 })} currentUserId="mum" onChanged={jest.fn()} />);
    expect(texts(tree)).toContain('You’re organising this');
    await act(async () => press(tree, 'group-gift-mark-bought'));
    expect(GroupGiftService.markBought).toHaveBeenCalledWith('g1');
    alert.mockRestore();
  });

  it('tells someone who chipped in what to settle up once bought', async () => {
    const tree = await render(<GroupGiftCard gift={gift({ status: 'bought', myAmount: 80 })} currentUserId="kim" onChanged={jest.fn()} />);
    expect(texts(tree)).toContain('You pledged $80, so settle up with Mum.');
    expect(has(tree, 'group-gift-chip-in')).toBe(false);
  });
});

it('starts a group gift from the item’s price', async () => {
  const started = jest.fn();
  const tree = await render(<GoInTogether itemId="i1" itemName="Espresso machine" price={349} ownerName="Sam" onStarted={started} />);
  expect(texts(tree).join(' ')).toContain('Sam won’t see.');
  act(() => press(tree, 'group-gift-start'));
  act(() => type(tree, 'group-gift-mine', '100'));
  await act(async () => press(tree, 'group-gift-start-save'));
  expect(GroupGiftService.start).toHaveBeenCalledWith('i1', 349, 100);
  expect(started).toHaveBeenCalled();
});

it('shows the group gift on the list row in place of the claim button', async () => {
  const item = { id: 'i1', listId: 'l1', name: 'Espresso machine', price: 349, substitutions: false, createdAt: null };
  const tree = await render(
    <GiftItemRow
      {...item}
      item={item}
      claim={{ itemId: 'i1', claimedBy: 'mum', listOwnerId: 'sam', claimedAt: null }}
      onPress={jest.fn()}
      onDelete={jest.fn()}
      currentUserId="kim"
      isOwner={false}
      onToggleClaim={jest.fn()}
      groupGift={gift()}
    />
  );
  expect(texts(tree)).toContain('Group gift · $220 of $349');
  expect(texts(tree)).not.toContain('Claimed');
});
