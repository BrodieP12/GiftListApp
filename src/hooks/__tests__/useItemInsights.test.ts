import { droppedPrice } from '../useItemInsights';

jest.mock('../useFlag', () => ({ FeatureFlags: {}, useFlag: () => false }));

const point = (price: number, currency: string | null = 'USD') => ({ price, currency, checkedAt: '2026-12-01' });

describe('droppedPrice', () => {
  it('is the tracked price only when it is lower and in dollars', () => {
    expect(droppedPrice({ price: 100 }, point(80))).toBe(80);
    expect(droppedPrice({ price: 100 }, point(80, null))).toBe(80);
    expect(droppedPrice({ price: 100 }, point(100))).toBeNull();
    expect(droppedPrice({ price: 100 }, point(120))).toBeNull();
    expect(droppedPrice({ price: 100 }, point(80, 'EUR'))).toBeNull();
    expect(droppedPrice({ price: null }, point(80))).toBeNull();
    expect(droppedPrice({ price: 100 }, undefined)).toBeNull();
  });
});
