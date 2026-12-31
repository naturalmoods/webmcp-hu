import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { requireBuild } from './helpers';
import { publishedSites, catalogSiteDetail, displayName } from '../src/lib/catalog.ts';
import { datasheetDescription } from '../src/lib/meta.ts';

// A találati listában látszó cím és leírás, a buildelt dist-ből olvasva.
requireBuild();
const DIST = process.env.DIST_DIR ?? join(process.cwd(), 'dist');
const unescape = (s: string) =>
  s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const head = (path: string) => {
  const html = readFileSync(join(DIST, path, 'index.html'), 'utf8');
  const get = (re: RegExp) => unescape(html.match(re)?.[1] ?? '');
  return {
    title: get(/<title>([^<]*)<\/title>/),
    description: get(/<meta name="description" content="([^"]*)"/),
    og: get(/<meta property="og:description" content="([^"]*)"/),
  };
};

test('a főoldal címe megnevezi a katalógust', () => {
  expect(head('').title).toBe('Magyar WebMCP katalógus · webmcp.hu');
});

test('minden kanonikus adatlap címe és leírása beszédes és egyedi', () => {
  const sites = publishedSites();
  const titles = new Set<string>();
  const descriptions = new Set<string>();
  for (const s of sites) {
    const { title, description, og } = head(join('info', s.host));
    const count = catalogSiteDetail(s.host).tools.filter((t) => !t.removedAt).length;
    expect(title).toContain('WebMCP');
    expect(title).toContain(displayName(s));
    expect(description).toContain(`${count} WebMCP eszközt észleltünk`);
    if (s.curated.description) expect(description).toContain(s.curated.description);
    expect(description.length, s.host).toBeGreaterThanOrEqual(60);
    expect(og).toBe(description);
    titles.add(title);
    descriptions.add(description);
  }
  expect(titles.size).toBe(sites.length);
  expect(descriptions.size).toBe(sites.length);
});

test('a leírás képesség nélkül, eszköz nélkül és hosszú listánál is ép', () => {
  const base = { name: 'X', host: 'x.hu', description: null, capabilities: [] };
  expect(datasheetDescription({ ...base, tools: ['a_tool'] })).toBe('X – 1 WebMCP eszközt észleltünk: a_tool.');
  expect(datasheetDescription({ ...base, tools: [] })).toContain('0 WebMCP eszközt');
  const tools = Array.from({ length: 30 }, (_, i) => `tool_${i}`);
  const long = datasheetDescription({ ...base, tools });
  expect(long.length).toBeLessThanOrEqual(160);
  expect(long).toMatch(/30 WebMCP eszközt észleltünk, többek között: tool_0, .*tool_\d+\.$/);
});
