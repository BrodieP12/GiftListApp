import { iconCandidates, normalizeShopDomain, sniffIconType } from './retailerIcon';

describe('normalizeShopDomain', () => {
  it('accepts plain shop domains', () => {
    expect(normalizeShopDomain('WWW.Walmart.com')).toBe('walmart.com');
    expect(normalizeShopDomain('amazon.co.uk.')).toBe('amazon.co.uk');
  });

  it('refuses anything else', () => {
    for (const bad of ['localhost', '127.0.0.1', 'shop', 'a..com', 'x.com/path', 'printer.local', 'evil.com:8080', '', 5, null]) {
      expect(normalizeShopDomain(bad)).toBeNull();
    }
  });
});

describe('iconCandidates', () => {
  const page = 'https://www.shop.example/';

  it('puts apple-touch-icon first, then bigger icons, then the fallbacks', () => {
    const html = `
      <link rel="icon" href="/fav-16.png" sizes="16x16">
      <link rel="icon" type="image/png" href="https://cdn.shop.example/fav-32.png" sizes="32x32">
      <link rel="apple-touch-icon" href="/touch.png">
      <link rel="icon" href="/logo.svg" type="image/svg+xml">
      <link rel="mask-icon" href="/mask.png">
      <link rel="stylesheet" href="/site.css">`;
    expect(iconCandidates(html, page)).toEqual([
      'https://www.shop.example/touch.png',
      'https://cdn.shop.example/fav-32.png',
      'https://www.shop.example/fav-16.png',
      'https://www.shop.example/apple-touch-icon.png',
      'https://www.shop.example/favicon.ico',
    ]);
  });

  it('falls back to the usual paths with no tags', () => {
    expect(iconCandidates('', page)).toEqual(['https://www.shop.example/apple-touch-icon.png', 'https://www.shop.example/favicon.ico']);
  });

  it('skips data: and javascript: hrefs and giant icons', () => {
    const html = '<link rel="icon" href="data:image/png;base64,AAA"><link rel="icon" href="javascript:x"><link rel="icon" href="/big.png" sizes="1024x1024">';
    expect(iconCandidates(html, page)).toEqual(['https://www.shop.example/apple-touch-icon.png', 'https://www.shop.example/favicon.ico']);
  });
});

describe('sniffIconType', () => {
  const bytes = (...head: number[]) => Uint8Array.from([...head, ...new Array(16).fill(0)]);

  it('reads the type from the first bytes', () => {
    expect(sniffIconType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))?.ext).toBe('png');
    expect(sniffIconType(bytes(0x00, 0x00, 0x01, 0x00))?.ext).toBe('ico');
    expect(sniffIconType(bytes(0xff, 0xd8, 0xff))?.ext).toBe('jpg');
    expect(sniffIconType(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50))?.ext).toBe('webp');
  });

  it('refuses SVG, HTML and tiny files', () => {
    expect(sniffIconType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(sniffIconType(new TextEncoder().encode('<!doctype html><html></html>'))).toBeNull();
    expect(sniffIconType(Uint8Array.from([0x89, 0x50]))).toBeNull();
  });
});
