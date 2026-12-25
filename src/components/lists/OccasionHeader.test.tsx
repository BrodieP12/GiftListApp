import React from 'react';
import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { OccasionHeader } from './OccasionHeader';
import { toDay } from '../../utils/occasions';

jest.mock('@expo/vector-icons', () => ({ FontAwesome5: () => null }));
jest.mock('../../services/CalendarService', () => ({ CalendarService: { openInCalendar: jest.fn(async () => true) } }));
jest.mock('../../services/LoggingService', () => ({ CrashLogger: { error: jest.fn() } }));
jest.mock('../../config/posthog', () => ({ posthog: { capture: jest.fn() } }));
const { CalendarService } = jest.requireMock('../../services/CalendarService');

/** A date `n` days from today, as stored. */
const inDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return toDay(d);
};

function render(props: Partial<React.ComponentProps<typeof OccasionHeader>>) {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <OccasionHeader
        list={{ title: 'My list', occasionKind: null, occasionDate: null, occasionRepeats: false, occasionReminders: true }}
        isOwner={false}
        {...props}
      />
    );
  });
  return tree;
}
const texts = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAll((n) => n.type === Text).map((n) => [].concat(n.props.children).join(''));
const has = (tree: renderer.ReactTestRenderer, testID: string) =>
  tree.root.findAll((n) => n.props.testID === testID).length > 0;

describe('OccasionHeader', () => {
  it('shows givers the countdown and that reminders are on', () => {
    const tree = render({
      list: { title: 'Sam’s list', occasionKind: 'birthday', occasionDate: inDays(14), occasionRepeats: false, occasionReminders: true },
    });
    expect(texts(tree)).toEqual(expect.arrayContaining(['14 days to go', 'Reminders on']));
  });

  it('adds a birthday to the calendar under the owner’s name', async () => {
    const tree = render({
      list: { title: 'Sam’s list', occasionKind: 'birthday', occasionDate: inDays(5), occasionRepeats: false, occasionReminders: false },
      ownerName: 'Sam',
    });
    expect(texts(tree)).not.toContain('Reminders on');
    await act(async () => { await tree.root.find((n) => n.props.testID === 'occasion-calendar' && n.props.onPress).props.onPress(); });
    expect(CalendarService.openInCalendar).toHaveBeenCalledWith(expect.objectContaining({ title: 'Sam’s birthday' }));
  });

  it('shows a giver their own day when the owner set one', () => {
    const list = { title: 'Christmas', occasionKind: 'christmas' as const, occasionDate: inDays(-2), occasionRepeats: true, occasionReminders: true };
    const all = texts(render({ list: { ...list, celebrateOn: inDays(14) } }));
    expect(all).toContain('14 days to go');
    expect(all.join(' ')).toContain('your day together');
    expect(texts(render({ list })).join(' ')).toContain('every year');
  });

  it('asks the owner for a date until they close it', () => {
    const onAddDate = jest.fn();
    expect(has(render({ isOwner: true, onAddDate, promptClosed: false }), 'occasion-prompt')).toBe(true);
    expect(has(render({ isOwner: true, onAddDate, promptClosed: true }), 'occasion-prompt')).toBe(false);
    expect(has(render({ isOwner: false, promptClosed: false }), 'occasion-prompt')).toBe(false);
  });

  it('says when a one-off day has passed, without a calendar button', () => {
    const tree = render({
      list: { title: 'Wedding', occasionKind: 'wedding', occasionDate: inDays(-3), occasionRepeats: false, occasionReminders: true },
    });
    expect(texts(tree).some((t) => t.startsWith('Was '))).toBe(true);
    expect(has(tree, 'occasion-calendar')).toBe(false);
    expect(texts(tree)).not.toContain('Reminders on');
  });

  it('offers the owner "See who gave what" after the day, when thank-yous are on', () => {
    const open = jest.fn();
    const past = { title: 'Christmas', occasionKind: 'christmas' as const, occasionDate: inDays(-2), occasionRepeats: false, occasionReminders: true };
    const tree = render({ list: past, isOwner: true, onWhoGaveWhat: open });
    act(() => tree.root.find((n) => n.props.testID === 'occasion-who-gave-what' && n.props.onPress).props.onPress());
    expect(open).toHaveBeenCalled();
    expect(has(render({ list: past, isOwner: false, onWhoGaveWhat: open }), 'occasion-who-gave-what')).toBe(false);
    expect(has(render({ list: { ...past, occasionDate: inDays(5) }, isOwner: true, onWhoGaveWhat: open }), 'occasion-who-gave-what')).toBe(false);
    expect(has(render({ list: past, isOwner: true }), 'occasion-who-gave-what')).toBe(false);
  });
});
