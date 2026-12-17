import { cleanProductQuery, productWords, rankOffers, readPageTitle, shopDomain, titleMatchScore, type Offer } from './offers';

describe('shopDomain', () => {
  it('reduces hosts to the shop', () => {
    expect(shopDomain('https://www.amazon.com/dp/B0')).toBe('amazon.com');
    expect(shopDomain('https://smile.amazon.co.uk/x')).toBe('amazon.co.uk');
    expect(shopDomain('https://m.shop.example.com.au/p')).toBe('example.com.au');
    expect(shopDomain('https://www.bestbuy.com/site/x')).toBe('bestbuy.com');
    expect(shopDomain('nope')).toBeNull();
  });
});

describe('titleMatchScore', () => {
  it('scores how much of the name a title covers', () => {
    expect(titleMatchScore('Sony WH-1000XM5 Headphones Black', 'Sony WH-1000XM5 Wireless Noise Canceling Headphones - Black')).toBe(1);
    expect(titleMatchScore('Red Road Bike', 'Road bike, 56cm')).toBeCloseTo(2 / 3);
  });

  it('needs every model number', () => {
    expect(titleMatchScore('PlayStation 5 Slim', 'PlayStation 4 Slim Console')).toBe(0);
  });

  it('rejects accessories for the product', () => {
    expect(titleMatchScore('iPhone 15 Pro', 'Clear Case for iPhone 15 Pro')).toBe(0);
    expect(titleMatchScore('iPhone 15 Pro Case', 'Clear Case for iPhone 15 Pro')).toBe(1);
  });

  it('ignores shop names and filler', () => {
    expect(productWords('Buy the LEGO Set at Amazon.com - Free Shipping')).toEqual(['lego', 'set']);
    expect(titleMatchScore('', 'Anything')).toBe(0);
  });
});

describe('cleanProductQuery', () => {
  it('cuts shop tails and long names', () => {
    expect(cleanProductQuery('Sony Headphones - Amazon.com')).toBe('Sony Headphones');
    expect(cleanProductQuery('Kite | Target')).toBe('Kite');
    expect(cleanProductQuery(Array.from({ length: 20 }, (_, i) => `w${i}`).join(' ')).split(' ')).toHaveLength(12);
  });
});

describe('readPageTitle', () => {
  it('prefers og:title and decodes entities', () => {
    expect(readPageTitle('<title>Site</title><meta property="og:title" content="Tom &amp; Jerry Mug">')).toBe('Tom & Jerry Mug');
    expect(readPageTitle('<title>\n  A  Mug </title>')).toBe('A Mug');
    expect(readPageTitle('<p>none</p>')).toBeNull();
  });
});

describe('rankOffers', () => {
  const offer = (domain: string, price: number | null, title = 'Sony WH-1000XM5 Headphones'): Offer => ({
    domain, url: `https://${domain}/p`, title, price, currency: price === null ? null : 'USD',
  });

  it('keeps matching listings from other shops, one each, cheapest first', () => {
    const ranked = rankOffers(
      [
        offer('amazon.com', 299),
        offer('walmart.com', 279),
        offer('walmart.com', 269),
        offer('bestbuy.com', null),
        offer('target.com', 289),
        offer('ebay.com', 99, 'Sony WH-1000XM5 replacement ear pads'),
      ],
      'Sony WH-1000XM5 Headphones',
      'amazon.com'
    );
    expect(ranked.map((o) => [o.domain, o.price])).toEqual([
      ['walmart.com', 269],
      ['target.com', 289],
      ['bestbuy.com', null],
    ]);
  });

  it('shows at most five shops', () => {
    const many = Array.from({ length: 8 }, (_, i) => offer(`shop${i}.com`, 100 + i));
    expect(rankOffers(many, 'Sony WH-1000XM5 Headphones', null)).toHaveLength(5);
  });
});
