import { buildRequest, isOutOfService, readAnswer, SEARCH_PROVIDERS, tidyResults } from './searchFormat';

const options = { query: 'red bike', maxResults: 5, excludeDomains: ['youtube.com'], wantImages: true, fast: true };
const body = (init: RequestInit) => JSON.parse(String(init.body));

describe('search services', () => {
  it('tries Linkup, then Exa, then Tavily, then Bright Data and the rest', () => {
    expect(SEARCH_PROVIDERS.slice(0, 4)).toEqual(['linkup', 'exa', 'tavily', 'brightdata']);
  });

  it('builds each service request', () => {
    const linkup = buildRequest('linkup', { key: 'k' }, options);
    expect(linkup.url).toBe('https://api.linkup.so/v1/search');
    expect((linkup.init.headers as Record<string, string>).Authorization).toBe('Bearer k');
    expect(body(linkup.init)).toEqual({
      q: 'red bike', depth: 'fast', outputType: 'searchResults', maxResults: 5, includeImages: true, excludeDomains: ['youtube.com'],
    });

    const exa = buildRequest('exa', { key: 'k' }, options);
    expect((exa.init.headers as Record<string, string>)['x-api-key']).toBe('k');
    expect(body(exa.init)).toMatchObject({ query: 'red bike', numResults: 5, type: 'fast', excludeDomains: ['youtube.com'] });

    const keyless = buildRequest('tavily', { key: '' }, { ...options, fast: false });
    expect((keyless.init.headers as Record<string, string>)['X-Tavily-Access-Mode']).toBe('keyless');
    expect(body(keyless.init)).toMatchObject({ search_depth: 'basic', include_images: true, exclude_domains: ['youtube.com'] });

    const bright = buildRequest('brightdata', { key: 'k', zone: 'my_serp' }, options);
    expect(bright.url).toBe('https://api.brightdata.com/request');
    expect(body(bright.init)).toMatchObject({ zone: 'my_serp', format: 'raw', method: 'GET' });
    expect(body(bright.init).url).toContain('brd_json=1');
    expect(body(buildRequest('brightdata', { key: 'k' }, options).init).zone).toBe('serp_api1');

    expect((buildRequest('serper', { key: 'k' }, options).init.headers as Record<string, string>)['X-API-KEY']).toBe('k');
    expect(buildRequest('serpapi', { key: 'k' }, options).url).toContain('engine=google');
    expect(buildRequest('scraperapi', { key: 'k' }, options).url).toContain('/structured/google/search?');
    expect(buildRequest('jina', { key: 'k' }, options).url).toBe('https://s.jina.ai/?q=red%20bike');
  });

  it("reads each service's answer into the same shape", () => {
    expect(readAnswer('linkup', { results: [
      { type: 'text', name: 'Bike', url: 'https://shop.example/bike', content: 'A bike' },
      { type: 'image', name: 'Bike', url: 'https://img.example/b.jpg' },
    ] })).toEqual({ results: [{ title: 'Bike', url: 'https://shop.example/bike', content: 'A bike' }], images: ['https://img.example/b.jpg'] });

    expect(readAnswer('exa', { results: [{ title: 'Bike', url: 'https://a.example/', text: 'x', image: 'https://img.example/1.jpg' }] }))
      .toEqual({ results: [{ title: 'Bike', url: 'https://a.example/', content: 'x' }], images: ['https://img.example/1.jpg'] });
    expect(readAnswer('tavily', { results: [{ title: 'T', url: 'https://t.example/', content: 'c' }], images: ['https://i.example/t.jpg'] }).images)
      .toEqual(['https://i.example/t.jpg']);
    expect(readAnswer('brightdata', { organic: [{ title: 'B', link: 'https://b.example/', description: 'd' }] }).results)
      .toEqual([{ title: 'B', url: 'https://b.example/', content: 'd' }]);
    expect(readAnswer('serper', { organic: [{ title: 'S', link: 'https://s.example/', snippet: 's' }] }).results[0].content).toBe('s');
    expect(readAnswer('serpapi', { organic_results: [{ title: 'P', link: 'https://p.example/', snippet: 'p', thumbnail: 'https://p.example/t.png' }] }))
      .toEqual({ results: [{ title: 'P', url: 'https://p.example/', content: 'p' }], images: ['https://p.example/t.png'] });
    expect(readAnswer('jina', { data: [{ title: 'J', url: 'https://j.example/', description: 'j' }] }).results[0].title).toBe('J');
  });

  it('copes with odd answers', () => {
    expect(readAnswer('serper', null)).toEqual({ results: [], images: [] });
    expect(readAnswer('exa', { results: [{ title: 'x', url: 'javascript:alert(1)' }, 'nope'] }).results).toEqual([]);
  });

  it('drops excluded sites and repeats', () => {
    const r = (url: string) => ({ title: '', url, content: '' });
    expect(tidyResults([r('https://www.youtube.com/v'), r('https://m.youtube.com/v'), r('https://a.example/'), r('https://a.example/'), r('https://b.example/')], ['youtube.com'], 5))
      .toEqual([r('https://a.example/'), r('https://b.example/')]);
    expect(tidyResults([r('https://a.example/'), r('https://b.example/')], [], 1)).toHaveLength(1);
  });

  it('treats credit and key refusals as "skip for a while"', () => {
    expect([401, 402, 403, 429].every(isOutOfService)).toBe(true);
    expect(isOutOfService(500)).toBe(false);
  });
});
