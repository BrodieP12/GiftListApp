jest.mock('../api/supabase', () => ({ supabase: { from: jest.fn(), functions: { invoke: jest.fn() } } }));

import { supabase } from '../api/supabase';
import { cheaperOffer, OffersService, type Offer } from './OffersService';

const offer = (domain: string, price: number | null, currency: string | null = 'USD'): Offer => ({
  domain, url: `https://${domain}/p`, title: 'x', price, currency,
});

describe('cheaperOffer', () => {
  it('picks the cheapest shop in dollars that saves something worth saying', () => {
    expect(cheaperOffer([offer('a.com', 95), offer('b.com', 90), offer('c.com', null)], 100)?.domain).toBe('b.com');
    expect(cheaperOffer([offer('a.com', 99.8)], 100)).toBeNull(); // 20¢ isn't worth it
    expect(cheaperOffer([offer('a.com', 50, 'EUR')], 100)).toBeNull();
    expect(cheaperOffer([offer('a.com', 120)], 100)).toBeNull();
    expect(cheaperOffer([offer('a.com', 50)], null)).toBeNull();
  });
});

describe('OffersService', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reads saved offers, dropping anything malformed', async () => {
    const chain: any = {
      select: () => chain,
      in: () => Promise.resolve({
        data: [{
          item_id: 'i1',
          searched_at: '2026-12-01T00:00:00Z',
          offers: [offer('a.com', 10), { domain: 'b.com', url: 'javascript:alert(1)' }, { url: 'https://c.com' }],
        }],
        error: null,
      }),
    };
    (supabase.from as jest.Mock).mockReturnValue(chain);
    const saved = await OffersService.getSavedOffers(['i1', 'i1']);
    expect(saved.get('i1')?.offers.map((o) => o.domain)).toEqual(['a.com']);
  });

  it('returns nothing on an error', async () => {
    const chain: any = { select: () => chain, in: () => Promise.resolve({ data: null, error: { message: 'x' } }) };
    (supabase.from as jest.Mock).mockReturnValue(chain);
    expect((await OffersService.getSavedOffers(['i1'])).size).toBe(0);
  });

  it('asks the function to search and passes on the daily limit', async () => {
    (supabase.functions.invoke as jest.Mock).mockResolvedValue({
      data: { offers: [offer('a.com', 10)], searchedAt: '2026-12-01T00:00:00Z', limited: true },
      error: null,
    });
    const found = await OffersService.findOffers('i1');
    expect(supabase.functions.invoke).toHaveBeenCalledWith('item-offers', { body: { itemId: 'i1', refresh: false } });
    expect(found).toMatchObject({ limited: true, searchedAt: '2026-12-01T00:00:00Z' });
    expect(found.offers).toHaveLength(1);
  });

  it('throws when the search fails', async () => {
    (supabase.functions.invoke as jest.Mock).mockResolvedValue({ data: null, error: { message: 'boom' } });
    await expect(OffersService.findOffers('i1')).rejects.toThrow('boom');
  });
});
