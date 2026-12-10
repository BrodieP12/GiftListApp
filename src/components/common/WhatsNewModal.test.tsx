import React from 'react';
import { Text, TouchableOpacity } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { WhatsNewModal } from './WhatsNewModal';
import { RELEASE_NOTES } from '../../constants/releaseNotes';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));

const allText = (tree: ReactTestRenderer) =>
  tree.root.findAllByType(Text).map((node) => [node.props.children].flat().join(''));

const render = (element: React.ReactElement) => {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(element);
  });
  return tree;
};

describe('WhatsNewModal', () => {
  it('lists every release with its version, date and highlights', () => {
    const tree = render(<WhatsNewModal visible notes={RELEASE_NOTES} onClose={jest.fn()} />);
    const text = allText(tree);

    for (const note of RELEASE_NOTES) {
      expect(text).toContain(`v${note.version}`);
      expect(text).toContain(note.title);
      note.highlights.forEach((line) => expect(text).toContain(line));
    }
    const year = RELEASE_NOTES[0].date.slice(0, 4);
    expect(text.filter((t) => t.includes(year))).toHaveLength(RELEASE_NOTES.length);
  });

  it('offers past updates from the launch pop-up and closes on "Got it"', () => {
    const onClose = jest.fn();
    const onShowAll = jest.fn();
    const tree = render(
      <WhatsNewModal visible notes={[RELEASE_NOTES[0]]} onClose={onClose} onShowAll={onShowAll} />
    );

    tree.root.findByProps({ accessibilityLabel: 'See all past updates' }).props.onPress();
    expect(onShowAll).toHaveBeenCalled();

    const gotIt = tree.root
      .findAllByType(TouchableOpacity)
      .find((node) => node.findAllByType(Text).some((t) => t.props.children === 'Got it'));
    gotIt!.props.onPress();
    expect(onClose).toHaveBeenCalled();
  });
});
