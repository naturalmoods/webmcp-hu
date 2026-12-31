import { test, expect } from '@playwright/test';
import { onRequestPost, parseHost } from '../functions/bekuldes';
import { extractIconLinks, isSafeHost, safeFetch } from '../scripts/fetch-site-icons.mjs';

// A böngésző az űrlapot Content-Lengthszel küldi; a Node Request ezt magától nem teszi rá.
const post = (fields: Record<string, string>, env: { GITHUB_TOKEN?: string } = { GITHUB_TOKEN: 't' }) => {
  const body = new URLSearchParams(fields).toString();
  return onRequestPost({ request: new Request('https://webmcp.hu/bekuldes', { method: 'POST', body, headers: {
    'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': String(new TextEncoder().encode(body).length) } }), env });
};
const target = (res: Response) => new URL(res.headers.get('Location')!).hash;

test('beküldés: cím értelmezése', () => {
  expect(parseHost('pelda.hu')).toBe('pelda.hu');
  expect(parseHost('  https://www.Pelda.HU/akarmi?x=1 ')).toBe('www.pelda.hu');
  expect(parseHost('http://bolt.pelda.hu.')).toBe('bolt.pelda.hu');
  expect(parseHost('https://példa.hu')).toBe('xn--plda-bpa.hu');
  for (const bad of ['', 'pelda', 'localhost', '127.0.0.1', 'https://10.0.0.1/', 'pelda.hu:8080', 'ftp://pelda.hu',
    'javascript:alert(1)', 'https://user:pw@pelda.hu', 'pelda .hu', `${'a'.repeat(300)}.hu`,
    'router.local', 'intranet.internal', 'service.onion', 'foo.localhost']) {
    expect(parseHost(bad), bad).toBeNull();
  }
});

test('beküldés: issue nyitása és visszajelzés', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const realFetch = globalThis.fetch;
  // A nyitott beküldések listája (GET) üres, az issue nyitása (POST) sikerül.
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (init.method !== 'POST') return Response.json([]);
    calls.push({ url, init });
    return new Response('{}', { status: 201 });
  }) as typeof fetch;
  try {
    const ok = await post({ oldal: 'https://pelda.hu/', web: '' });
    expect(ok.status).toBe(303);
    expect(target(ok)).toBe('#koszonjuk');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.github.com/repos/naturalmoods/webmcp-hu/issues');
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ title: 'pelda.hu', labels: ['bekuldes'] });

    expect(target(await post({ oldal: 'pelda.hu', web: 'spam' }))).toBe('#koszonjuk');
    expect(target(await post({ oldal: 'nem cím' }))).toBe('#hibas-cim');
    expect(target(await post({ oldal: 'pelda.hu' }, {}))).toBe('#hiba');
    expect(calls).toHaveLength(1);

    globalThis.fetch = (async () => new Response('', { status: 500 })) as typeof fetch;
    expect(target(await post({ oldal: 'pelda.hu' }))).toBe('#hiba');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('beküldés: már nyitott beküldésre nem nyit új issue-t, a lista hibájánál igen', async () => {
  const posts: string[] = [];
  const realFetch = globalThis.fetch;
  let list: Response | (() => never) = Response.json([{ title: 'pelda.hu' }, { title: 'masik.hu' }]);
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (init.method === 'POST') { posts.push(JSON.parse(String(init.body)).title); return new Response('{}', { status: 201 }); }
    expect(url).toContain('labels=bekuldes&state=open');
    return typeof list === 'function' ? list() : list.clone();
  }) as typeof fetch;
  try {
    expect(target(await post({ oldal: 'https://pelda.hu/' }))).toBe('#koszonjuk');
    expect(posts).toEqual([]);
    expect(target(await post({ oldal: 'uj.hu' }))).toBe('#koszonjuk');
    expect(posts).toEqual(['uj.hu']);
    list = new Response('', { status: 502 });
    expect(target(await post({ oldal: 'pelda.hu' }))).toBe('#koszonjuk');
    list = () => { throw new TypeError('network'); };
    expect(target(await post({ oldal: 'pelda.hu' }))).toBe('#koszonjuk');
    expect(posts).toEqual(['uj.hu', 'pelda.hu', 'pelda.hu']);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('beküldés: túl nagy vagy Content-Length nélküli törzs elutasítva', async () => {
  const big = new Request('https://webmcp.hu/bekuldes', { method: 'POST', body: `oldal=${'a'.repeat(3000)}.hu`,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': '3009' } });
  expect(target(await onRequestPost({ request: big, env: { GITHUB_TOKEN: 't' } }))).toBe('#hibas-cim');
  const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('oldal=pelda.hu')); c.close(); } });
  const chunked = new Request('https://webmcp.hu/bekuldes', { method: 'POST', body: stream, duplex: 'half',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' } } as RequestInit);
  expect(target(await onRequestPost({ request: chunked, env: { GITHUB_TOKEN: 't' } }))).toBe('#hibas-cim');
});

test('beküldés oldal: űrlap és csak a célzott visszajelzés látszik', async ({ page }) => {
  await page.goto('/bekuldes');
  await expect(page.getByLabel('Az oldal címe')).toBeVisible();
  await expect(page.locator('form.bekuldes')).toHaveAttribute('action', '/bekuldes');
  await expect(page.locator('.bekuldes-uzenet:visible')).toHaveCount(0);
  await expect(page.locator('input[name="hp_uzenet"]')).not.toBeInViewport();
  await page.goto('/bekuldes#koszonjuk');
  await expect(page.locator('#koszonjuk')).toBeVisible();
  await expect(page.locator('#koszonjuk')).toBeFocused();
  await expect(page.locator('.bekuldes-uzenet:visible')).toHaveCount(1);
});

test('beküldés: CSRF, hibás Content-Type és hamisított Content-Length elutasítva', async () => {
  const formBody = 'oldal=pelda.hu';
  const baseHeaders = {
    'Content-Type': 'application/x-www-form-urlencoded',
    'Content-Length': String(formBody.length),
  };
  const extras: Record<string, string>[] = [
    { Origin: 'https://evil.example' },
    { Origin: 'null' },
    { 'Sec-Fetch-Site': 'cross-site' },
    { Referer: 'https://evil.example/form' },
  ];
  for (const extra of extras) {
    const res = await onRequestPost({
      request: new Request('https://webmcp.hu/bekuldes', { method: 'POST', body: formBody, headers: { ...baseHeaders, ...extra } }),
      env: { GITHUB_TOKEN: 't' },
    });
    expect(res.status).toBe(403);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  }

  const jsonReq = new Request('https://webmcp.hu/bekuldes', {
    method: 'POST', body: '{"oldal":"pelda.hu"}',
    headers: { 'Content-Type': 'application/json', 'Content-Length': '20' },
  });
  expect(target(await onRequestPost({ request: jsonReq, env: { GITHUB_TOKEN: 't' } }))).toBe('#hibas-cim');

  // Hamisított, kis Content-Length túlméretes törzzsel: a stream-korlát elkapja.
  const spoofed = new Request('https://webmcp.hu/bekuldes', {
    method: 'POST', body: `oldal=${'a'.repeat(3000)}.hu`,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': '20' },
  });
  const spoofedRes = await onRequestPost({ request: spoofed, env: { GITHUB_TOKEN: 't' } });
  expect(target(spoofedRes)).toBe('#hibas-cim');
  expect(spoofedRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
});

test('fetch-site-icons: belső IP, data: URL és hibás host elutasítva', async () => {
  const html = `
    <link rel="icon" href="http://127.0.0.1/a.png">
    <link rel="icon" href="data:image/svg+xml,<svg/>">
    <link rel="icon" href="javascript:alert(1)">
    <link rel="icon" href="/ok.png">
  `;
  expect(extractIconLinks(html, 'https://pelda.hu/')).toEqual(['https://pelda.hu/ok.png', 'https://pelda.hu/favicon.ico']);
  expect(isSafeHost('pelda.hu')).toBe(true);
  expect(isSafeHost('../etc/passwd')).toBe(false);
  await expect(safeFetch('http://127.0.0.1/icon.png', { maxBytes: 1024 })).rejects.toThrow(/Non-public/);
  await expect(safeFetch('http://169.254.169.254/latest/meta-data/', { maxBytes: 1024 })).rejects.toThrow(/Non-public/);
});
