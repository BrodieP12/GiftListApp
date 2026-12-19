import React from 'react';
import { AlertButton, Modal, Text } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { orderAlertButtons, WebAlertHost } from './WebAlertHost';
import { currentWebAlert, resetWebAlertForTests, showWebAlert } from '../../services/webAlert';

const texts = (tree: ReactTestRenderer) =>
  tree.root.findAllByType(Text).map((node) => [node.props.children].flat().join(''));
/** The pressable dialog button whose label is `label`. */
const button = (tree: ReactTestRenderer, label: string) => {
  let node = tree.root.findAllByType(Text).find((t) => t.props.children === label)!.parent;
  while (node && typeof node.props.onPress !== 'function') node = node.parent;
  return node!;
};

const render = async (platform = 'web') => {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(<WebAlertHost platform={platform} />);
  });
  return tree;
};

describe('orderAlertButtons', () => {
  const cancel: AlertButton = { text: 'Cancel', style: 'cancel' };
  const a: AlertButton = { text: 'A' };
  const b: AlertButton = { text: 'B' };

  it('puts Cancel on the left of a pair', () => {
    expect(orderAlertButtons([a, cancel])).toEqual([cancel, a]);
  });

  it('puts Cancel at the bottom of a stack', () => {
    expect(orderAlertButtons([cancel, a, b])).toEqual([a, b, cancel]);
  });
});

describe('WebAlertHost', () => {
  beforeEach(() => resetWebAlertForTests());

  it('shows a dialog queued before it mounted', async () => {
    showWebAlert('Early', 'Before the app drew');
    const tree = await render();
    expect(texts(tree)).toEqual(expect.arrayContaining(['Early', 'Before the app drew', 'OK']));
  });

  it('runs the pressed button and moves to the next dialog', async () => {
    const onDelete = jest.fn();
    const tree = await render();
    await act(async () => {
      showWebAlert('Delete list?', undefined, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: onDelete },
      ]);
      showWebAlert('Next');
    });

    await act(async () => button(tree, 'Delete').props.onPress());
    expect(onDelete).toHaveBeenCalled();
    expect(texts(tree)).toContain('Next');
    expect(texts(tree)).not.toContain('Delete list?');

    await act(async () => button(tree, 'OK').props.onPress());
    expect(tree.root.findAllByType(Modal)).toHaveLength(0);
  });

  it('chooses Cancel on Escape', async () => {
    const onCancel = jest.fn();
    const tree = await render();
    await act(async () => {
      showWebAlert('Leave?', undefined, [
        { text: 'Stay' },
        { text: 'Cancel', style: 'cancel', onPress: onCancel },
      ]);
    });
    await act(async () => tree.root.findByType(Modal).props.onRequestClose());
    expect(onCancel).toHaveBeenCalled();
    expect(currentWebAlert()).toBeNull();
  });

  it('ignores Escape when there is no safe choice', async () => {
    const tree = await render();
    await act(async () => {
      showWebAlert('Pick one', undefined, [{ text: 'A' }, { text: 'B' }]);
    });
    await act(async () => tree.root.findByType(Modal).props.onRequestClose());
    expect(currentWebAlert()?.title).toBe('Pick one');
  });

  it('draws nothing on phones', async () => {
    showWebAlert('Hidden');
    const tree = await render('android');
    expect(tree.toJSON()).toBeNull();
  });
});
