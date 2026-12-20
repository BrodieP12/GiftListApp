import { MAX_LINK_PHOTO_BYTES, bytesToBase64, readLinkPhotoUrl, sniffImageType } from './linkPhoto';

const bytes = (...parts: (number[] | string)[]) =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));

describe('readLinkPhotoUrl', () => {
  it('accepts absolute http(s) addresses', () => {
    expect(readLinkPhotoUrl({ url: 'https://cdn.shop.example/a.jpg?w=800' })).toBe('https://cdn.shop.example/a.jpg?w=800');
    expect(readLinkPhotoUrl({ url: 'http://shop.example/a.png' })).toBe('http://shop.example/a.png');
  });

  it('refuses anything else', () => {
    for (const body of [null, {}, { url: 42 }, { url: '' }, { url: '/a.jpg' }, { url: 'file:///etc/passwd' },
      { url: 'data:image/png;base64,AAAA' }, { url: 'javascript:alert(1)' }, { url: `https://a.example/${'x'.repeat(2100)}` }]) {
      expect(readLinkPhotoUrl(body)).toBeNull();
    }
  });
});

describe('sniffImageType', () => {
  it('recognises the photo types browsers can resize', () => {
    expect(sniffImageType(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe('image/jpeg');
    expect(sniffImageType(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(sniffImageType(bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 '))).toBe('image/webp');
    expect(sniffImageType(bytes('GIF89a', [0, 0]))).toBe('image/gif');
    expect(sniffImageType(bytes([0, 0, 0, 0x1c], 'ftypavif', [0]))).toBe('image/avif');
  });

  it('refuses web pages, SVG and junk, whatever the server called them', () => {
    expect(sniffImageType(bytes('<!DOCTYPE html><html>'))).toBeNull();
    expect(sniffImageType(bytes('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeNull();
    expect(sniffImageType(bytes('RIFF', [1, 2, 3, 4], 'WAVE'))).toBeNull();
    expect(sniffImageType(bytes([0, 0, 0, 0x1c], 'ftypmp42'))).toBeNull();
    expect(sniffImageType(new Uint8Array(0))).toBeNull();
    expect(sniffImageType(bytes([0xff, 0xd8]))).toBeNull();
  });
});

describe('bytesToBase64', () => {
  it('round-trips big photos without overflowing', () => {
    const big = new Uint8Array(200_000).map((_, i) => (i * 31) % 256);
    const back = Uint8Array.from(atob(bytesToBase64(big)), (c) => c.charCodeAt(0));
    expect(back).toEqual(big);
    expect(MAX_LINK_PHOTO_BYTES).toBe(10 * 1024 * 1024);
  });
});
