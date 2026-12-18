import { bestBuySearchUrl, bestBuySku, bestBuySkuUrl, readBestBuyProducts } from './bestBuyFormat';

describe('Best Buy Products API', () => {
  it('reads the SKU from Best Buy links', () => {
    expect(bestBuySku('https://www.bestbuy.com/site/sony-headphones/6505727.p?skuId=6505727')).toBe('6505727');
    expect(bestBuySku('https://www.bestbuy.com/site/sony-headphones/6505727.p')).toBe('6505727');
    expect(bestBuySku('https://www.bestbuy.com/product/sony-headphones/J3Z9?skuId=6505727')).toBe('6505727');
    expect(bestBuySku('https://www.walmart.com/ip/6505727.p?skuId=6505727')).toBeNull();
    expect(bestBuySku('not a url')).toBeNull();
  });

  it('builds lookups by SKU and by name', () => {
    const bySku = new URL(bestBuySkuUrl('KEY', '6505727'));
    expect(bySku.origin + bySku.pathname).toBe('https://api.bestbuy.com/v1/products(sku=6505727)');
    expect(bySku.searchParams.get('apiKey')).toBe('KEY');
    expect(bySku.searchParams.get('format')).toBe('json');
    expect(bySku.searchParams.get('show')).toContain('salePrice');

    const byName = bestBuySearchUrl('KEY', 'Sony WH-1000XM5 Wireless (Black)!')!;
    expect(byName).toContain('/v1/products(search=sony&search=wh&search=1000xm5&search=wireless&search=black)?');
    expect(new URL(byName).searchParams.get('pageSize')).toBe('3');
    expect(bestBuySearchUrl('KEY', '!!')).toBeNull();
  });

  it('reads products, preferring the sale price', () => {
    expect(readBestBuyProducts({ products: [
      { sku: 6505727, name: 'Sony headphones', salePrice: 329.99, regularPrice: 399.99, url: 'https://www.bestbuy.com/site/x/6505727.p', image: 'https://pisces.bbystatic.com/a.jpg', shortDescription: 'Quiet', manufacturer: 'Sony' },
      { sku: 1, name: 'No price', regularPrice: '19.5', url: 'https://www.bestbuy.com/site/y/1.p' },
      { sku: 2, name: 'Elsewhere', salePrice: 5, url: 'https://evil.example/' },
      { sku: 3, salePrice: 5, url: 'https://www.bestbuy.com/site/z/3.p' },
    ] })).toEqual([
      { sku: '6505727', name: 'Sony headphones', price: 329.99, url: 'https://www.bestbuy.com/site/x/6505727.p', image: 'https://pisces.bbystatic.com/a.jpg', description: 'Quiet', brand: 'Sony' },
      { sku: '1', name: 'No price', price: 19.5, url: 'https://www.bestbuy.com/site/y/1.p', image: '', description: '', brand: '' },
    ]);
    expect(readBestBuyProducts({ error: 'bad key' })).toEqual([]);
  });
});
