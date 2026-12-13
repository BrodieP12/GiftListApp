// Runs under Deno (`deno test`) or Node 22+ (`node --test supabase/functions/_shared/net_test.ts`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchPublic, isPublicHttpUrl } from './net.ts';

/** Replaces global fetch with canned responses keyed by URL; records each request. */
function stubFetch(routes: Record<string, { status: number; location?: string }>) {
  const calls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const route = routes[url];
    if (!route) throw new Error(`unexpected fetch ${url}`);
    const headers = route.location ? { location: route.location } : undefined;
    return Promise.resolve(new Response(null, { status: route.status, headers }));
  }) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = original) };
}

test('isPublicHttpUrl blocks internal addresses and allows public ones', () => {
  for (const bad of [
    'http://localhost/', 'http://127.0.0.1/', 'http://10.0.0.5/', 'http://169.254.169.254/',
    'http://192.168.1.1/', 'http://[::1]/', 'http://intranet/', 'http://db.internal/', 'file:///etc/passwd',
  ]) {
    assert.equal(isPublicHttpUrl(bad), false, bad);
  }
  assert.equal(isPublicHttpUrl('https://www.example.com/product/1'), true);
});

test('fetchPublic refuses a redirect to an internal address without requesting it', async () => {
  const stub = stubFetch({
    'https://shop.example.com/item': { status: 302, location: 'http://169.254.169.254/latest/meta-data/' },
  });
  try {
    await assert.rejects(fetchPublic('https://shop.example.com/item'), /Blocked non-public URL/);
    assert.deepEqual(stub.calls, ['https://shop.example.com/item']);
  } finally {
    stub.restore();
  }
});

test('fetchPublic follows public redirects, including relative ones', async () => {
  const stub = stubFetch({
    'https://amzn.example/abc': { status: 301, location: 'https://shop.example.com/p' },
    'https://shop.example.com/p': { status: 302, location: '/p/final' },
    'https://shop.example.com/p/final': { status: 200 },
  });
  try {
    const res = await fetchPublic('https://amzn.example/abc');
    assert.equal(res.status, 200);
    assert.equal(stub.calls.length, 3);
  } finally {
    stub.restore();
  }
});

test('fetchPublic gives up after too many redirects', async () => {
  const stub = stubFetch({ 'https://loop.example.com/': { status: 302, location: '/' } });
  try {
    await assert.rejects(fetchPublic('https://loop.example.com/'), /Too many redirects/);
  } finally {
    stub.restore();
  }
});
