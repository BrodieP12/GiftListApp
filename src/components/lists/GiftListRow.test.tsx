import React from 'react';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { GiftListRow } from './GiftListRow';
import { GiftList } from '../../types/models';
import { hasMousePointer } from '../../utils/pointer';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'me' } }) }));
jest.mock('../../utils/pointer', () => ({ hasMousePointer: jest.fn() }));

const list: GiftList = {
  id: 'l1',
  ownerId: 'me',
  title: 'Birthday',
  isPrivate: true,
  isArchived: false,
  createdAt: null,
};

const render = async (onDelete?: (id: string) => void) => {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(<GiftListRow list={list} onPress={() => {}} onDelete={onDelete} />);
  });
  return tree;
};

const deleteButtons = (tree: ReactTestRenderer) =>
  tree.root.findAll((node) => node.props.testID === 'delete-list-l1' && typeof node.props.onPress === 'function');

describe('GiftListRow', () => {
  it('offers a delete button on a computer, which asks the same as the swipe', async () => {
    (hasMousePointer as jest.Mock).mockReturnValue(true);
    const onDelete = jest.fn();
    const tree = await render(onDelete);
    const [button] = deleteButtons(tree);
    expect(button.props.accessibilityLabel).toBe('Archive or delete Birthday');
    await act(async () => button.props.onPress());
    expect(onDelete).toHaveBeenCalledWith('l1');
  });

  it('leaves phones to swipe', async () => {
    (hasMousePointer as jest.Mock).mockReturnValue(false);
    expect(deleteButtons(await render(jest.fn()))).toHaveLength(0);
  });

  it("shows no button for a list the user can't delete", async () => {
    (hasMousePointer as jest.Mock).mockReturnValue(true);
    expect(deleteButtons(await render(undefined))).toHaveLength(0);
  });
});
