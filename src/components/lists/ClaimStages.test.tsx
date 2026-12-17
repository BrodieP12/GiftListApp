import React from 'react';
import { Text } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { GiftItemRow } from './GiftItemRow';
import { ItemDetailModal } from './ItemDetailModal';
import { ClaimStageCard } from './ClaimStageCard';
import { GiftItem, GiftItemUI, ItemClaim } from '../../types/models';
import { claimStatusText, nextStage, releaseDate, stageHint } from '../../utils/claimStages';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('react-native-gesture-handler', () => {
  const { View } = jest.requireActual('react-native');
  return { Swipeable: View };
});
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('../../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
jest.mock('../common/RetailerIcon', () => ({ RetailerIcon: () => null }));
jest.mock('../common/PhotoCarousel', () => ({ PhotoCarousel: () => null }));
jest.mock('./PriceHistoryCard', () => ({ PriceHistoryCard: () => null }));
jest.mock('./WatchPrice', () => ({ WatchPriceRow: () => null }));
jest.mock('./WhereToBuy', () => ({ WhereToBuyRow: () => null }));

const ME = 'giver-1';
const item: GiftItem = {
  id: 'item-1', listId: 'list-1', name: 'Red road bike', price: 249.99, substitutions: false, createdAt: null,
};
const claimOf = (over: Partial<ItemClaim> = {}): ItemClaim => ({
  itemId: 'item-1', claimedBy: ME, listOwnerId: 'owner-1', claimedAt: '2026-12-14T12:00:00Z',
  stage: 'reserved', boughtAt: null, deliveredAt: null, autoRelease: true, ...over,
});

const render = (el: React.ReactElement) => {
  let tree!: ReactTestRenderer;
  act(() => { tree = create(el); });
  return tree;
};
const texts = (tree: ReactTestRenderer) =>
  tree.root.findAllByType(Text).map((n) => [n.props.children].flat().join(''));
const pressable = (tree: ReactTestRenderer, id: string) =>
  tree.root.findAll((n) => n.props.testID === id && typeof n.props.onPress === 'function');

describe('claim stage wording', () => {
  it('says where a gift has got, and who has it', () => {
    expect(claimStatusText(claimOf(), ME)).toBe('Reserved by you');
    expect(claimStatusText(claimOf({ claimedBy: 'j' }), ME, 'Jordan')).toBe('Reserved by Jordan · not bought yet');
    expect(claimStatusText(claimOf({ claimedBy: 'j' }), ME)).toBe('Reserved · not bought yet');
    expect(claimStatusText(claimOf({ claimedBy: 'm', stage: 'bought' }), ME, 'Mum')).toBe('Bought by Mum');
    expect(claimStatusText(claimOf({ stage: 'bought' }), ME)).toBe('Bought by you');
    expect(claimStatusText(claimOf({ claimedBy: 'm', stage: 'delivered' }), ME, 'Mum')).toBe('Delivered');
  });

  it('treats claims from before stages as Reserved', () => {
    expect(claimStatusText(claimOf({ stage: undefined }), ME)).toBe('Reserved by you');
  });

  it('steps through the stages in order', () => {
    expect(nextStage('reserved')).toBe('bought');
    expect(nextStage('bought')).toBe('delivered');
    expect(nextStage('delivered')).toBeNull();
  });

  it('releases a reservation 14 days after it was made, and tells you when', () => {
    expect(releaseDate(claimOf())?.toISOString()).toBe('2026-12-28T12:00:00.000Z');
    expect(stageHint(claimOf())).toBe(
      'Other givers see this as Reserved. If you haven’t bought it by Dec 24 we’ll remind you once; it’s released on Dec 28.'
    );
  });

  it('never releases old claims or bought gifts', () => {
    expect(releaseDate(claimOf({ autoRelease: false }))).toBeNull();
    expect(releaseDate(claimOf({ stage: 'bought' }))).toBeNull();
    expect(stageHint(claimOf({ autoRelease: false }))).toBe('Other givers see this as Reserved. Mark it bought once you’ve got it.');
  });
});

describe('GiftItemRow with claim stages', () => {
  const row = (claim: ItemClaim | null, extra: Record<string, unknown> = {}) =>
    render(
      <GiftItemRow
        {...item}
        item={item}
        claim={claim ?? ({ claimedBy: '' } as ItemClaim)}
        onPress={jest.fn()}
        onDelete={jest.fn()}
        currentUserId={ME}
        isOwner={false}
        onToggleClaim={jest.fn()}
        claimStages
        onSetStage={jest.fn()}
        {...extra}
      />
    );

  it('offers Reserve on a free gift', () => {
    const onToggleClaim = jest.fn();
    const tree = row(null, { onToggleClaim });
    expect(texts(tree)).toContain('Reserve');
    expect(texts(tree)).not.toContain('Claim');
    act(() => pressable(tree, 'row-reserve')[0].props.onPress());
    expect(onToggleClaim).toHaveBeenCalledWith('item-1', null);
  });

  it('offers "I bought it" on your own reservation', () => {
    const onSetStage = jest.fn();
    const tree = row(claimOf(), { onSetStage });
    expect(texts(tree)).toContain('Reserved by you');
    act(() => pressable(tree, 'row-mark-bought')[0].props.onPress());
    expect(onSetStage).toHaveBeenCalledWith('item-1', 'bought');
  });

  it('shows someone else’s reservation with their name and no button', () => {
    const tree = row(claimOf({ claimedBy: 'j' }), { claimerName: 'Jordan' });
    expect(texts(tree)).toContain('Reserved by Jordan · not bought yet');
    expect(pressable(tree, 'row-reserve')).toHaveLength(0);
    expect(pressable(tree, 'row-mark-bought')).toHaveLength(0);
  });

  it('leaves the next steps of a bought gift to the item sheet', () => {
    const tree = row(claimOf({ stage: 'bought' }));
    expect(texts(tree)).toContain('Bought by you');
    expect(pressable(tree, 'row-mark-bought')).toHaveLength(0);
  });

  it('shows the owner nothing about claims', () => {
    const tree = row(claimOf({ claimedBy: 'j', stage: 'delivered' }), { isOwner: true, claimerName: 'Jordan' });
    expect(texts(tree).some((t) => /Reserved|Bought|Delivered|Reserve/.test(t))).toBe(false);
  });

  it('keeps Claim and Unclaim while the flag is off', () => {
    const tree = row(claimOf(), { claimStages: false });
    expect(texts(tree)).toContain('Unclaim');
    expect(texts(tree)).not.toContain('Reserved by you');
  });
});

describe('ClaimStageCard', () => {
  it('moves the gift on one stage at a time', () => {
    const onSetStage = jest.fn();
    const tree = render(<ClaimStageCard claim={claimOf()} onSetStage={onSetStage} onRelease={jest.fn()} />);
    expect(texts(tree)).toContain('Mark as bought');
    act(() => pressable(tree, 'claim-stage-next')[0].props.onPress());
    expect(onSetStage).toHaveBeenCalledWith('bought');
  });

  it('shows when each stage was reached', () => {
    const tree = render(
      <ClaimStageCard
        claim={claimOf({ stage: 'bought', boughtAt: '2026-12-18T12:00:00Z' })}
        onSetStage={jest.fn()}
        onRelease={jest.fn()}
      />
    );
    expect(texts(tree)).toEqual(expect.arrayContaining(['Dec 14', 'Dec 18', '—', 'Mark as delivered']));
  });

  it('has no next step once delivered, and can still be released', () => {
    const onRelease = jest.fn();
    const tree = render(<ClaimStageCard claim={claimOf({ stage: 'delivered' })} onSetStage={jest.fn()} onRelease={onRelease} />);
    expect(pressable(tree, 'claim-stage-next')).toHaveLength(0);
    act(() => pressable(tree, 'claim-stage-release')[0].props.onPress());
    expect(onRelease).toHaveBeenCalled();
  });
});

describe('ItemDetailModal with claim stages', () => {
  const sheet = (claim: ItemClaim | null, extra: Record<string, unknown> = {}) =>
    render(
      <ItemDetailModal
        item={{ ...item, claimStatus: claim } as GiftItemUI}
        isOwner={false}
        currentUserId={ME}
        onClose={jest.fn()}
        onToggleClaim={jest.fn()}
        claimStages
        onSetStage={jest.fn()}
        {...extra}
      />
    );

  it('shows your own reservation as a stepper', () => {
    const onSetStage = jest.fn();
    const tree = sheet(claimOf(), { onSetStage });
    expect(texts(tree)).toContain('Your gift');
    act(() => pressable(tree, 'claim-stage-next')[0].props.onPress());
    expect(onSetStage).toHaveBeenCalledWith('item-1', 'bought');
  });

  it('releases your gift and closes the sheet', () => {
    const onToggleClaim = jest.fn();
    const onClose = jest.fn();
    const tree = sheet(claimOf(), { onToggleClaim, onClose });
    act(() => pressable(tree, 'claim-stage-release')[0].props.onPress());
    expect(onToggleClaim).toHaveBeenCalledWith('item-1', ME);
    expect(onClose).toHaveBeenCalled();
  });

  it('offers Reserve This Item on a free gift', () => {
    const onToggleClaim = jest.fn();
    const tree = sheet(null, { onToggleClaim });
    act(() => pressable(tree, 'sheet-reserve')[0].props.onPress());
    expect(onToggleClaim).toHaveBeenCalledWith('item-1', null);
  });

  it('shows who has someone else’s gift, without letting you take it', () => {
    const tree = sheet(claimOf({ claimedBy: 'm', stage: 'bought' }), { claimerName: 'Mum' });
    expect(texts(tree)).toContain('Bought by Mum');
    expect(pressable(tree, 'sheet-reserve')[0].props.disabled).toBe(true);
    expect(texts(tree)).not.toContain('Your gift');
  });

  it('shows the owner no claim controls', () => {
    const tree = sheet(null, { isOwner: true });
    expect(texts(tree).some((t) => /Reserve|Your gift/.test(t))).toBe(false);
  });
});
