import { absoluteImageUrl, collectProductImages, jsonLdImages, MAX_PRODUCT_IMAGES } from './productImages';

const page = 'https://shop.example/products/mug?variant=1';

describe('absoluteImageUrl', () => {
  it('resolves relative and protocol-relative links against the page', () => {
    expect(absoluteImageUrl('/img/a.jpg', page)).toBe('https://shop.example/img/a.jpg');
    expect(absoluteImageUrl('//cdn.shopify.com/a.jpg?v=2', page)).toBe('https://cdn.shopify.com/a.jpg?v=2');
    expect(absoluteImageUrl(' https://cdn.example/b.png ', page)).toBe('https://cdn.example/b.png');
  });

  it('drops links the app cannot use', () => {
    expect(absoluteImageUrl('data:image/png;base64,AAAA', page)).toBeNull();
    expect(absoluteImageUrl('https://shop.example/logo.svg', page)).toBeNull();
    expect(absoluteImageUrl('javascript:alert(1)', page)).toBeNull();
    expect(absoluteImageUrl('', page)).toBeNull();
    expect(absoluteImageUrl(42, page)).toBeNull();
  });
});

describe('jsonLdImages', () => {
  it('reads URLs, ImageObjects and lists of both', () => {
    expect(jsonLdImages('https://a/1.jpg')).toEqual(['https://a/1.jpg']);
    expect(jsonLdImages([
      'https://a/1.jpg',
      { '@type': 'ImageObject', url: 'https://a/2.jpg' },
      { contentUrl: 'https://a/3.jpg' },
      { width: 100 },
      null,
    ])).toEqual(['https://a/1.jpg', 'https://a/2.jpg', 'https://a/3.jpg']);
    expect(jsonLdImages(undefined)).toEqual([]);
  });
});

describe('collectProductImages', () => {
  it('keeps source order and drops the same photo at another size', () => {
    expect(collectProductImages([
      ['//cdn.shopify.com/files/red.jpg?v=1&width=800', '//cdn.shopify.com/files/blue.jpg'],
      ['https://cdn.shopify.com/files/red.jpg?v=1', '/img/box.webp'],
      ['https://cdn.shopify.com/files/blue.jpg?width=1200'],
    ], page)).toEqual([
      'https://cdn.shopify.com/files/red.jpg?v=1&width=800',
      'https://cdn.shopify.com/files/blue.jpg',
      'https://shop.example/img/box.webp',
    ]);
  });

  it('keeps links told apart only by their query when they are not image files', () => {
    expect(collectProductImages([['https://img.example/render?id=1', 'https://img.example/render?id=2']], page))
      .toHaveLength(2);
  });

  it('returns at most the limit', () => {
    const many = Array.from({ length: 10 }, (_, i) => `https://cdn.example/${i}.jpg`);
    expect(collectProductImages([many], page)).toHaveLength(MAX_PRODUCT_IMAGES);
  });
});
