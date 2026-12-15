import { parseShopifyProductUrl, readShopifyProduct, pickOffer, htmlToText } from './shopify';

/** Trimmed-down `/products/<handle>.js` answer, shaped like a real Shopify store's. */
const blanket = {
  id: 8123,
  title: 'Weighted Dreamer Blanket',
  vendor: 'Comfrt',
  description: '<p>Our coziest blanket,&nbsp;now <strong>weighted</strong>.</p><ul><li>15 lbs</li></ul>',
  featured_image: '//comfrt.com/cdn/shop/files/blanket.jpg?v=1',
  images: ['//comfrt.com/cdn/shop/files/blanket.jpg?v=1', '//comfrt.com/cdn/shop/files/lavender.jpg?v=2'],
  options: [
    { name: 'Color', position: 1, values: ['Lavender', 'Onyx'] },
    { name: 'Size', position: 2, values: ['Large', 'XL'] },
  ],
  variants: [
    { id: 46391781293000, title: 'Onyx / Large', option1: 'Onyx', option2: 'Large', option3: null, price: 14900, featured_image: null },
    {
      id: 46391781326892, title: 'Lavender / Large', option1: 'Lavender', option2: 'Large', option3: null, price: 15900,
      featured_image: { src: '//comfrt.com/cdn/shop/files/lavender.jpg?v=2' },
    },
  ],
};

describe('parseShopifyProductUrl', () => {
  it('reads the handle and variant from a product link', () => {
    expect(parseShopifyProductUrl('https://comfrt.com/products/weighted-dreamer-blanket?variant=46391781326892')).toEqual({
      jsonUrl: 'https://comfrt.com/products/weighted-dreamer-blanket.js',
      handle: 'weighted-dreamer-blanket',
      variantId: '46391781326892',
    });
  });

  it('handles collection paths, locale prefixes and links without a variant', () => {
    expect(parseShopifyProductUrl('https://shop.example/collections/sale/products/red-bike')).toMatchObject({
      jsonUrl: 'https://shop.example/products/red-bike.js',
      variantId: null,
    });
    expect(parseShopifyProductUrl('https://shop.example/en-ca/products/red-bike/?variant=12')).toMatchObject({
      jsonUrl: 'https://shop.example/en-ca/products/red-bike.js',
      variantId: '12',
    });
  });

  it('ignores links that are not product pages', () => {
    expect(parseShopifyProductUrl('https://www.amazon.com/dp/B000')).toBeNull();
    expect(parseShopifyProductUrl('https://shop.example/products/red-bike/reviews')).toBeNull();
    expect(parseShopifyProductUrl('https://shop.example/products/red-bike.json')).toBeNull();
    expect(parseShopifyProductUrl('not a url')).toBeNull();
  });
});

describe('readShopifyProduct', () => {
  it('uses the variant in the link for the name, price and photo', () => {
    expect(readShopifyProduct(blanket, '46391781326892')).toEqual({
      name: 'Weighted Dreamer Blanket (Color: Lavender, Size: Large)',
      price: 159,
      description: 'Our coziest blanket, now weighted. 15 lbs',
      image: 'https://comfrt.com/cdn/shop/files/lavender.jpg?v=2',
      images: ['https://comfrt.com/cdn/shop/files/lavender.jpg?v=2', 'https://comfrt.com/cdn/shop/files/blanket.jpg?v=1'],
      brand: 'Comfrt',
    });
  });

  it('falls back to the first variant without naming it when the link names none', () => {
    expect(readShopifyProduct(blanket, null)).toMatchObject({
      name: 'Weighted Dreamer Blanket',
      price: 149,
      image: 'https://comfrt.com/cdn/shop/files/blanket.jpg?v=1',
    });
    expect(readShopifyProduct(blanket, '999')).toMatchObject({ name: 'Weighted Dreamer Blanket', price: 149 });
  });

  it('leaves out "Default Title" and uses the variant title when option names are missing', () => {
    const single = { title: 'Mug', variants: [{ id: 1, title: 'Default Title', option1: 'Default Title', price: 1200 }] };
    expect(readShopifyProduct(single, '1')).toMatchObject({ name: 'Mug', price: 12 });

    const noNames = { title: 'Hoodie', variants: [{ id: 2, title: 'Black / XL', option1: 'Black', option2: 'XL', price: 17000 }] };
    expect(readShopifyProduct(noNames, '2')).toMatchObject({ name: 'Hoodie (Black / XL)', price: 170 });
  });

  it('rejects answers that are not products', () => {
    expect(readShopifyProduct(null, null)).toBeNull();
    expect(readShopifyProduct({ title: 'x' }, null)).toBeNull();
    expect(readShopifyProduct({ variants: [{ id: 1 }] }, null)).toBeNull();
  });
});

describe('pickOffer', () => {
  const offers = [
    { price: '149.00', url: 'https://comfrt.com/products/b?variant=111' },
    { price: '159.00', url: 'https://comfrt.com/products/b?variant=222' },
  ];

  it('picks the offer for the variant in the link', () => {
    expect(pickOffer(offers, '222')).toBe(offers[1]);
  });

  it('falls back to the first offer, and accepts a single offer object', () => {
    expect(pickOffer(offers, null)).toBe(offers[0]);
    expect(pickOffer(offers, '22')).toBe(offers[0]);
    expect(pickOffer(offers[1], null)).toBe(offers[1]);
    expect(pickOffer(undefined, null)).toBeNull();
  });
});

describe('htmlToText', () => {
  it('strips tags, decodes entities and trims to length', () => {
    expect(htmlToText('<p>A &amp; B&#39;s</p><p>next</p>')).toBe("A & B's next");
    expect(htmlToText('x'.repeat(500)).length).toBe(400);
  });
});
