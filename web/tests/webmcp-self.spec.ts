import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { requireBuild } from './helpers';
import { publishedSites } from '../src/lib/catalog.ts';
import { onRequest } from '../functions/mcp.ts';

requireBuild();
const sample = publishedSites()[0]!;
const wwwSample = publishedSites().find((s) => s.host.startsWith('www.'))!;
const DIST = process.env.OUT_DIR ?? join(process.cwd(), 'dist');

// Hamis modelContexttel elkapjuk az oldal WebMCP-regisztrációját.
async function webmcp(page: import('@playwright/test').Page, rejectRegistration = false) {
  await page.addInitScript((rejectRegistration) => {
    const tools: Record<string, any> = {};
    (window as any).__tools = tools;
    (window as any).__unhandled = [];
    window.addEventListener('unhandledrejection', (event) => (window as any).__unhandled.push(String(event.reason)));
    Object.defineProperty(document, 'modelContext', { value: {
      async registerTool(tool: any, _options?: { signal?: AbortSignal }) {
        tools[tool.name] = tool;
        if (rejectRegistration) throw new Error('Registration failed');
      },
    } });
  }, rejectRegistration);
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => Object.keys((window as any).__tools).length)).toBeGreaterThan(0);
  return {
    list: () => page.evaluate(() => Object.values((window as any).__tools).map(({ execute, ...t }: any) => t)),
    call: (name: string, args: object) =>
      page.evaluate(([n, a]) => (window as any).__tools[n].execute(a, { signal: new AbortController().signal }), [name, args] as const),
  };
}

// Az MCP-végpont a Pages Function közvetlen hívásával, a dist-ből kiszolgált JSON-nal.
let nextId = 1;
async function mcp(method: string, params?: object, fetchAssets?: () => Promise<Response>) {
  const env = { ASSETS: { fetch: fetchAssets ?? (async (u: string) => new Response(readFileSync(join(DIST, new URL(u).pathname)))) } };
  const request = new Request('https://webmcp.hu/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }) });
  return (await onRequest({ request, env })).json();
}

test('az oldal regisztrálja és kiszolgálja a saját WebMCP-eszközeit', async ({ page }) => {
  const { call } = await webmcp(page);
  expect((await call('search_webmcp_sites', {})).length).toBe(publishedSites().length);
  const hits = await call('search_webmcp_sites', { query: sample.host.toUpperCase() });
  expect(hits.map((s: any) => s.host)).toContain(sample.host);
  const one = await call('get_webmcp_site', { host: `https://www.${sample.host}/` });
  expect(one.host).toBe(sample.host);
  expect(one.tools.length).toBeGreaterThan(0);
  for (const host of [wwwSample.host, wwwSample.host.replace(/^www\./, '')]) {
    expect((await call('get_webmcp_site', { host })).host).toBe(wwwSample.host);
  }
  // Többszavas keresés AND logikával, és alias-host feloldása.
  const multi = await call('search_webmcp_sites', { query: `${sample.host} ${sample.curated.category!}` });
  expect(multi.map((s: any) => s.host)).toContain(sample.host);
  const aliased = publishedSites().find((s) => s.aliases.length > 0);
  if (aliased) {
    expect((await call('get_webmcp_site', { host: aliased.aliases[0]! })).host).toBe(aliased.host);
  }
  await expect(call('get_webmcp_site', { host: 'nincs-ilyen.hu' })).rejects.toThrow(/Nincs ilyen oldal/);
});

test('az MCP-végpont ugyanazt adja, mint az oldal WebMCP-je', async ({ page }) => {
  const init = await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
  expect(init.result.protocolVersion).toBe('2025-06-18');
  expect(init.result.capabilities.tools).toBeTruthy();

  const web = await webmcp(page);
  const { result } = await mcp('tools/list');
  const registered = await web.list();
  expect(result.tools).toEqual(registered);
  for (const list of [registered, result.tools]) {
    expect(list.every((tool: any) => tool.annotations.readOnlyHint === true)).toBe(true);
    expect(list.find((tool: any) => tool.name === 'get_webmcp_site').annotations.untrustedContentHint).toBe(true);
  }

  for (const [name, args] of [['search_webmcp_sites', { query: 'bolt' }], ['get_webmcp_site', { host: sample.host }]] as const) {
    const r = await mcp('tools/call', { name, arguments: args });
    expect(JSON.parse(r.result.content[0].text)).toEqual(await web.call(name, args));
  }
  expect((await mcp('tools/call', { name: 'get_webmcp_site', arguments: { host: 'nincs-ilyen.hu' } })).result.isError).toBe(true);
  expect((await mcp('tools/call', { name: 'nincs' })).error.code).toBe(-32602);
  expect((await mcp('foo/bar')).error.code).toBe(-32601);
});

for (const failure of ['network', 'http', 'json']) {
  test(`WebMCP: sikertelen katalógusletöltés után újrapróbálkozik (${failure})`, async ({ page }) => {
    let requests = 0;
    await page.route('**/katalogus.json', async (route) => {
      if (++requests !== 1) return route.continue();
      if (failure === 'network') return route.abort('failed');
      return route.fulfill({ status: failure === 'http' ? 503 : 200, contentType: 'application/json', body: '{' });
    });
    const web = await webmcp(page);
    await expect(web.call('search_webmcp_sites', {})).rejects.toThrow();
    expect((await web.call('search_webmcp_sites', {})).length).toBe(publishedSites().length);
    expect((await web.call('get_webmcp_site', { host: sample.host })).host).toBe(sample.host);
    expect(requests).toBe(2);
  });
}

for (const timing of ['already', 'later']) {
  test(`WebMCP: ${timing === 'already' ? 'előre' : 'menet közben'} megszakított hívás nem szakítja meg a párhuzamos letöltést`, async ({ page }) => {
    let requests = 0;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/katalogus.json', async (route) => {
      requests++;
      await pending;
      await route.continue();
    });
    const web = await webmcp(page);
    try {
      await page.evaluate(({ timing, host }) => {
        const w = window as any;
        const controller = new AbortController();
        const reason = new DOMException('Cancelled execution', 'AbortError');
        w.__abort = () => controller.abort(reason);
        if (timing === 'already') w.__abort();
        w.__tools.search_webmcp_sites.execute({}, { signal: controller.signal }).then(
          () => { w.__abortOutcome = 'resolved'; },
          (error: unknown) => { w.__abortOutcome = error === reason ? 'same abort reason' : String(error); },
        );
        w.__parallel = w.__tools.get_webmcp_site.execute({ host }, { signal: new AbortController().signal }).then(
          (value: unknown) => ({ value }), (error: unknown) => ({ error: String(error) }),
        );
      }, { timing, host: sample.host });
      await expect.poll(() => requests).toBe(1);
      if (timing === 'later') await page.evaluate(() => (window as any).__abort());
      // A letöltés még áll: a megszakításnak attól függetlenül kell visszautasítania.
      await expect.poll(() => page.evaluate(() => (window as any).__abortOutcome)).toBe('same abort reason');
      release();
      const result = await page.evaluate(() => (window as any).__parallel);
      expect(result.value.host).toBe(sample.host);
      expect((await web.call('search_webmcp_sites', {})).length).toBe(publishedSites().length);
      expect(requests).toBe(1);
      expect(await page.evaluate(() => (window as any).__unhandled)).toEqual([]);
    } finally {
      release();
    }
  });
}

test('WebMCP: a regisztráció promise-hibája nem lesz kezeletlen elutasítás', async ({ page }) => {
  const errors: string[] = [], warnings: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'warning') warnings.push(message.text()); });
  const web = await webmcp(page, true);
  const count = (await web.list()).length;
  await expect.poll(() => warnings.filter((message) => message.startsWith('WebMCP registration failed:')).length).toBe(count);
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => (window as any).__unhandled)).toEqual([]);
});

for (const failure of ['network', 'http', 'json']) {
  test(`MCP: katalógusbetöltési hiba JSON-RPC -32603 választ ad (${failure})`, async () => {
    const id = nextId;
    const result = await mcp('tools/call', { name: 'search_webmcp_sites', arguments: {} }, async () => {
      if (failure === 'network') throw new Error('Private asset failure');
      return new Response('{', { status: failure === 'http' ? 503 : 200 });
    });
    expect(result).toEqual({ jsonrpc: '2.0', id, error: { code: -32603, message: 'Catalog unavailable' } });
  });
}
