import { classifyLinkError, classifyLinkResponse, isHomepageRedirect, pageTitle } from './linkHealth';

const product = 'https://shop.example.com/products/red-bike';
const answer = (status: number, extra: Partial<Parameters<typeof classifyLinkResponse>[0]> = {}) =>
  classifyLinkResponse({ originalUrl: product, finalUrl: product, status, ...extra });

describe('classifyLinkResponse', () => {
  it('calls 404 and 410 broken', () => {
    expect(answer(404)).toEqual({ result: 'broken', reason: 'not_found' });
    expect(answer(410)).toEqual({ result: 'broken', reason: 'gone' });
  });

  it('never calls a block or a server hiccup broken', () => {
    for (const status of [401, 403, 429, 999]) expect(answer(status)).toEqual({ result: 'unknown', reason: 'blocked' });
    expect(answer(500)).toEqual({ result: 'unknown', reason: 'server_error' });
    expect(answer(503)).toEqual({ result: 'unknown', reason: 'server_error' });
    expect(answer(400)).toEqual({ result: 'unknown', reason: 'error' });
  });

  it('calls a working product page ok', () => {
    expect(answer(200, { bodyStart: '<html><head><title>Red Bike – Shop</title>' })).toEqual({ result: 'ok', reason: 'ok' });
  });

  it('spots a product that now sends you to the home page', () => {
    expect(answer(200, { finalUrl: 'https://www.shop.example.com/' })).toEqual({ result: 'broken', reason: 'homepage_redirect' });
  });

  it('spots "not found" pages that answer 200', () => {
    expect(answer(200, { bodyStart: '<title>\n  Page Not Found | Shop\n</title>' })).toEqual({ result: 'broken', reason: 'soft_404' });
    expect(answer(200, { bodyStart: '<title>Sorry, this product is no longer available</title>' }).result).toBe('broken');
  });

  it('does not mistake product names with numbers for a 404 page', () => {
    expect(answer(200, { bodyStart: '<title>Model 4040 Lamp</title>' }).result).toBe('ok');
  });
});

describe('isHomepageRedirect', () => {
  it('counts the home page and country home pages', () => {
    expect(isHomepageRedirect(product, 'https://shop.example.com')).toBe(true);
    expect(isHomepageRedirect(product, 'https://shop.example.com/en-us/')).toBe(true);
  });

  it('ignores links that were the home page, other pages and other sites', () => {
    expect(isHomepageRedirect('https://shop.example.com/', 'https://shop.example.com/')).toBe(false);
    expect(isHomepageRedirect(product, 'https://shop.example.com/products/red-bike-2024')).toBe(false);
    expect(isHomepageRedirect(product, 'https://other.example.com/')).toBe(false);
    expect(isHomepageRedirect('not a url', '/')).toBe(false);
  });
});

describe('pageTitle', () => {
  it('reads and tidies the title', () => {
    expect(pageTitle('<head><title lang="en"> A  \n B </title>')).toBe('A B');
    expect(pageTitle('<p>no title</p>')).toBeNull();
    expect(pageTitle(undefined)).toBeNull();
  });
});

describe('classifyLinkError', () => {
  it('treats timeouts as unknown', () => {
    const timeout = new Error('signal timed out');
    timeout.name = 'TimeoutError';
    expect(classifyLinkError(timeout)).toEqual({ result: 'unknown', reason: 'timeout' });
  });

  it('treats a host that no longer exists as broken', () => {
    expect(classifyLinkError(new TypeError('error sending request: dns error: failed to lookup address information'))).toEqual({
      result: 'broken',
      reason: 'no_such_host',
    });
  });

  it('finds the DNS failure in the error cause', () => {
    const err = new TypeError('fetch failed', { cause: new Error('dns error: Name or service not known') });
    expect(classifyLinkError(err).reason).toBe('no_such_host');
  });

  it('treats anything else as unknown', () => {
    expect(classifyLinkError(new Error('Refusing to fetch a non-public address'))).toEqual({ result: 'unknown', reason: 'error' });
    expect(classifyLinkError('connection reset')).toEqual({ result: 'unknown', reason: 'error' });
  });
});
