import React from 'react';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import DatePicker from './DatePicker.web';

/** Renders the web picker and returns its <input>. */
const render = async (props: Partial<React.ComponentProps<typeof DatePicker>> = {}) => {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(<DatePicker value={new Date(2026, 11, 25)} {...props} />);
  });
  return tree.root.findByType('input');
};

/** Simulates the browser reporting `value` from the field. */
const type = (input: ReturnType<ReactTestRenderer['root']['findByType']>, value: string) =>
  act(async () => input.props.onChange({ currentTarget: { value } }));

describe('DatePicker (web)', () => {
  it("is the browser's date field, starting on the given day", async () => {
    const input = await render({ maximumDate: new Date(2027, 0, 31, 15, 30) });
    expect(input.props.type).toBe('date');
    expect(input.props.defaultValue).toBe('2026-12-25');
    expect(input.props.min).toBe('1900-01-01');
    expect(input.props.max).toBe('2027-01-31');
  });

  it('reports the chosen day at local midnight, like the phone picker', async () => {
    const onChange = jest.fn();
    const input = await render({ onChange });
    await type(input, '2027-03-14');
    const [event, date] = onChange.mock.calls[0];
    expect(event.type).toBe('set');
    expect(date).toEqual(new Date(2027, 2, 14));
  });

  it('ignores cleared, half-typed and out-of-range days', async () => {
    const onChange = jest.fn();
    const input = await render({
      onChange,
      minimumDate: new Date(2020, 0, 1),
      maximumDate: new Date(2026, 11, 31),
    });
    await type(input, '');
    await type(input, '0002-03-14');
    await type(input, '2019-12-31');
    await type(input, '2027-01-01');
    expect(onChange).not.toHaveBeenCalled();

    await type(input, '2026-12-31');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("allows today as a birthday when the maximum is now", async () => {
    const onChange = jest.fn();
    const now = new Date();
    const input = await render({ onChange, maximumDate: now });
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    await type(input, today);
    expect(onChange).toHaveBeenCalled();
  });
});
