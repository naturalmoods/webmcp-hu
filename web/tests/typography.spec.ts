import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { requireBuild } from './helpers';
import { publishedSites } from '../src/lib/catalog.ts';

// Visszatérő hibaosztály: az Astro/JSX elnyeli a sortörést egy soron kezdődő
// inline elem előtt, és „…07. ·35 858” vagy „…oldalon —nem hívtuk…” lesz belőle.
// Ez a teszt a LEBUILDELT lapokon fogja meg, mielőtt kimenne.
const DIST = process.env.DIST_DIR ?? join(process.cwd(), 'dist');

requireBuild();

const INLINE = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'code', 'data', 'del', 'dfn', 'em',
  'i', 'ins', 'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub',
  'sup', 'time', 'u', 'var', 'wbr',
]);

/**
 * Szöveggé alakítás úgy, hogy a BLOKK-elemek határán szóköz keletkezik, az
 * inline elemek határán viszont nem — így csak a tényleges hiányzó szóközök
 * maradnak, nem a szomszédos bekezdések összeolvadása.
 */
function inlineText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?([a-z][a-z0-9]*)\b[^>]*>/gi, (_m, tag: string) =>
      INLINE.has(tag.toLowerCase()) ? '' : ' '
    )
    .replace(/&(?:nbsp|#160);/g, ' ')
    // Az entitásokat fel kell oldani: a `&quot;` záró pontosvesszője különben
    // hiányzó szóköznek látszik a következő szó előtt.
    .replace(/&(?:quot|#34);/g, '"')
    .replace(/&(?:apos|#39);/g, "'")
    .replace(/&(?:lt|#60);/g, '<')
    .replace(/&(?:gt|#62);/g, '>')
    .replace(/&(?:amp|#38);/g, '&')
    .replace(/&lbrace;|&#123;/g, '{')
    .replace(/&rbrace;|&#125;/g, '}');
}

const pages = [
  'index.html',
  'meres/index.html',
  'mi-az-a-webmcp/index.html',
  'shopify-webmcp-eszkozok/index.html',
  '404.html',
  ...publishedSites().slice(0, 6).map((s) => join('info', s.host, 'index.html')),
];

// Írásjel után közvetlenül szó: ott szóköznek kell lennie. A `:` kimarad, mert
// jogos helyeken is tapad (URL-ek, `a:1` jellegű minták a tool-leírásokban).
const STUCK = /[·—;,](?=[\p{L}\p{N}])/gu;

for (const page of pages) {
  test(`nincs hiányzó szóköz inline elem körül: ${page}`, () => {
    const text = inlineText(readFileSync(join(DIST, page), 'utf8'));
    const hits = [...text.matchAll(STUCK)].map((m) =>
      text.slice(Math.max(0, m.index - 40), m.index + 40).replace(/\s+/g, ' ').trim()
    );
    expect(hits, `hiányzó szóköz:\n${hits.join('\n')}`).toEqual([]);
  });
}
