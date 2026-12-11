import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { ShareCodeModal } from './ShareCodeModal';

jest.mock('../../services/ShareService', () => ({
  ShareService: { shareList: jest.fn() },
}));
const { ShareService } = jest.requireMock('../../services/ShareService');

it('shares the code and list title from the Share button', () => {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <ShareCodeModal visible shareCode="ABC1234" listTitle="Christmas" sharerName="Sam" onClose={jest.fn()} />,
    );
  });

  const shareButton = tree.root.find(
    n => n.props.accessibilityLabel === 'Share list outside the app' && typeof n.props.onPress === 'function',
  );
  act(() => shareButton.props.onPress());

  expect(ShareService.shareList).toHaveBeenCalledWith({
    shareCode: 'ABC1234',
    listTitle: 'Christmas',
    sharerName: 'Sam',
    source: 'list_created',
  });
  act(() => tree.unmount());
});
