import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { requireBuild } from './helpers';
import { breadcrumbLd } from '../src/lib/jsonld.ts';
import { bySlug, displayName } from '../src/lib/catalog.ts';

requireBuild();
const DIST = process.env.DIST_DIR ?? 'dist';
const read = (path: string) => readFileSync(join(DIST, path, 'index.html'), 'utf8');
const blocks = (html: string) =>
  [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]!));
const canonical = (html: string) => html.match(/<link rel="canonical" href="([^"]+)"/)![1]!;

test('a főoldalon pontosan egy WebSite van, a canonical címmel', () => {
  const html = read('.');
  expect(blocks(html)).toEqual([{ '@context': 'https://schema.org', '@type': 'WebSite', name: 'webmcp.hu', url: canonical(html) }]);
});

test('minden kanonikus adatlapon egy BreadcrumbList, az alias-oldalakon semmi', () => {
  const home = canonical(read('.'));
  for (const [host, { site, isAlias }] of bySlug()) {
    const html = read(`info/${host}`);
    expect(blocks(html), host).toEqual(isAlias ? [] : [{
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Katalógus', item: home },
        { '@type': 'ListItem', position: 2, name: displayName(site), item: canonical(html) },
      ],
    }]);
  }
});

test('a katalógus szövege nem tudja lezárni a script elemet', () => {
  const name = '</script><script>alert(1)</script><!--';
  const json = breadcrumbLd('https://a.example/', name, 'https://a.example/info/a/');
  expect(json).not.toContain('<');
  expect(JSON.parse(json).itemListElement[1].name).toBe(name);
});
