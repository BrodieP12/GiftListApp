import { parsePriceInput, formatPriceForInput, MAX_PRICE } from './price';

describe('parsePriceInput', () => {
  it('treats a blank field as no price', () => {
    expect(parsePriceInput('   ')).toEqual({ ok: true, value: null });
  });

  it('reads plain numbers and rounds to cents', () => {
    expect(parsePriceInput('24.99')).toEqual({ ok: true, value: 24.99 });
    expect(parsePriceInput('10')).toEqual({ ok: true, value: 10 });
    expect(parsePriceInput('3.456')).toEqual({ ok: true, value: 3.46 });
  });

  it('ignores a currency symbol, spaces and thousands separators', () => {
    expect(parsePriceInput(' $1,299.00 ')).toEqual({ ok: true, value: 1299 });
  });

  it('rejects text that is not a number', () => {
    expect(parsePriceInput('abc').ok).toBe(false);
    expect(parsePriceInput('1.2.3').ok).toBe(false);
    expect(parsePriceInput('-5').ok).toBe(false);
    expect(parsePriceInput('.').ok).toBe(false);
  });

  it('rejects prices above the limit', () => {
    expect(parsePriceInput(String(MAX_PRICE + 1)).ok).toBe(false);
  });
});

describe('formatPriceForInput', () => {
  it('shows two decimals, or nothing when there is no price', () => {
    expect(formatPriceForInput(5)).toBe('5.00');
    expect(formatPriceForInput(null)).toBe('');
    expect(formatPriceForInput(0)).toBe('');
  });
});
