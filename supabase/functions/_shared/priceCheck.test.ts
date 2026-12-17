import { readPriceFromHtml, toPrice } from './priceCheck';

const ldJson = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;

describe('readPriceFromHtml', () => {
  it('reads a JSON-LD offer', () => {
    const html = ldJson({ '@type': 'Product', name: 'Bike', offers: { '@type': 'Offer', price: '249.99', priceCurrency: 'usd' } });
    expect(readPriceFromHtml(html)).toEqual({ price: 249.99, currency: 'USD' });
  });

  it('finds the product inside @graph and skips broken blocks', () => {
    const html =
      '<script type="application/ld+json">{ not json</script>' +
      ldJson({ '@graph': [{ '@type': 'WebPage' }, { '@type': ['Product'], offers: [{ price: 30, priceCurrency: 'GBP' }] }] });
    expect(readPriceFromHtml(html)).toEqual({ price: 30, currency: 'GBP' });
  });

  it("picks the linked Shopify variant's offer", () => {
    const html = ldJson({
      '@type': 'Product',
      offers: [
        { url: 'https://s.example/products/x?variant=1', price: '20.00', priceCurrency: 'USD' },
        { url: 'https://s.example/products/x?variant=2', price: '25.00', priceCurrency: 'USD' },
      ],
    });
    expect(readPriceFromHtml(html, '2')?.price).toBe(25);
    expect(readPriceFromHtml(html)?.price).toBe(20);
  });

  it('reads AggregateOffer lowPrice and priceSpecification', () => {
    expect(readPriceFromHtml(ldJson({ '@type': 'Product', offers: { '@type': 'AggregateOffer', lowPrice: 12.5 } }))).toEqual({
      price: 12.5,
      currency: null,
    });
    expect(
      readPriceFromHtml(ldJson({ '@type': 'Product', offers: { priceSpecification: { price: '9.99', priceCurrency: 'EUR' } } }))
    ).toEqual({ price: 9.99, currency: 'EUR' });
  });

  it('falls back to price meta tags', () => {
    const html =
      '<meta property="product:price:amount" content="1,299.00">' + '<meta property="product:price:currency" content="AUD">';
    expect(readPriceFromHtml(html)).toEqual({ price: 1299, currency: 'AUD' });
  });

  it('never guesses from page text', () => {
    expect(readPriceFromHtml('<p>Now only $19.99!</p>')).toBeNull();
    expect(readPriceFromHtml(ldJson({ '@type': 'Product', offers: { price: '0' } }))).toBeNull();
  });
});

describe('toPrice', () => {
  it('keeps positive prices to the cent', () => {
    expect(toPrice('$1,049.999')).toBe(1050);
    expect(toPrice(5)).toBe(5);
    expect(toPrice(-1)).toBeNull();
    expect(toPrice('free')).toBeNull();
    expect(toPrice(null)).toBeNull();
  });
});
