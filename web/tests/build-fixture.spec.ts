import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Teljes buildek fixture-adaton: azt bizonyítják, hogy a katalógus szélső
// esetei (üres katalógus, hiányos rekord, alias, katalóguson kívüli rekord)
// nem törik el a buildet, és a kimenet az elvárt.
const FIX = join(process.cwd(), 'tests', 'fixtures');
const SNAP = join(FIX, 'snapshot-min');

// Sorosan: a fixture-buildek ugyanazt a `.astro/` munkakönyvtárat használják.
test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

type Built = { out: string; cleanup(): void };

// A kimenet a projekten BELÜL kap ideiglenes könyvtárat: az Astro átnevezéssel
// mozgatja a prerender-kimenetet, és `/tmp` másik fájlrendszeren EXDEV-et ad.
function build(catalogFile: string): Built {
  const out = mkdtempSync(join(process.cwd(), '.tmp-build-'));
  execFileSync('npx', ['astro', 'build'], {
    env: { ...process.env, SNAPSHOT_DIR: SNAP, CATALOG_FILE: catalogFile, OUT_DIR: out },
    stdio: 'pipe',
    encoding: 'utf8',
  });
  return { out, cleanup: () => rmSync(out, { recursive: true, force: true }) };
}

function verify(out: string, catalogFile: string): string {
  return execFileSync('node', ['verify.mjs'], {
    env: { ...process.env, SNAPSHOT_DIR: SNAP, CATALOG_FILE: catalogFile, DIST_DIR: out },
    stdio: 'pipe',
    encoding: 'utf8',
  });
}

const detail = (out: string, host: string) => join(out, 'info', host, 'index.html');
const locs = (out: string) =>
  [...readFileSync(join(out, 'sitemap-0.xml'), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);

test('az üres katalógus nem töri el a buildet', () => {
  const b = build(join(FIX, 'catalog-empty.json'));
  try {
    // A statikus oldalak megvannak, adatlap egy sem.
    expect(existsSync(join(b.out, 'index.html'))).toBe(true);
        expect(existsSync(join(b.out, '404.html'))).toBe(true);
    expect(existsSync(detail(b.out, 'teljes.example'))).toBe(false);
    expect(existsSync(detail(b.out, 'uj.example'))).toBe(false);
    const html = readFileSync(join(b.out, 'index.html'), 'utf8');
    expect(html).not.toMatch(/undefined|NaN|\[object Object\]/);
    // A sitemapben csak a statikus oldalak.
    expect(locs(b.out).some((l) => l.includes('/info/teljes.example'))).toBe(false);
    // A verify is átmegy: nincs publikált bejegyzés, tehát nincs mit hiányolni.
    expect(verify(b.out, join(FIX, 'catalog-empty.json'))).toContain('BUILD-KAPU: PASS');
  } finally {
    b.cleanup();
  }
});

test('a fixture-katalógus buildje: alias él, sitemap egyedi, új rekord kimarad', () => {
  const catalogFile = join(FIX, 'catalog-min.json');
  const b = build(catalogFile);
  try {
    // Kanonikus adatlapok
    for (const host of ['teljes.example', 'hianyos.example', 'szolgaltatas.example',
                        'bolt.szolgaltatas.example', 'eltunt.example']) {
      expect(existsSync(detail(b.out, host)), `nincs adatlapja: ${host}`).toBe(true);
    }
    // Az alias-URL él, de a kanonikusra mutat és nem indexelhető
    const alias = readFileSync(detail(b.out, 'www.teljes.example'), 'utf8');
    expect(alias).toContain('<link rel="canonical" href="https://webmcp.hu/info/teljes.example/"');
    expect(alias).toContain('name="robots" content="noindex');
    expect(alias).toContain('/info/teljes.example/');

    // A katalógusban nem szereplő rekordnak NINCS oldala
    expect(existsSync(detail(b.out, 'uj.example'))).toBe(false);

    // A hiányos rekord adatlapja értelmes marad, kitalált érték nélkül
    const hianyos = readFileSync(detail(b.out, 'hianyos.example'), 'utf8');
    expect(hianyos).toContain('hianyos.example');
    expect(hianyos).not.toMatch(/undefined|NaN|\[object Object\]/);

    // Sitemap: minden kanonikus adatlap benne, alias nincs, duplikáció nincs
    const urls = locs(b.out);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls).toContain('https://webmcp.hu/info/teljes.example/');
    expect(urls.some((l) => l.includes('/info/www.teljes.example'))).toBe(false);
    expect(urls.some((l) => l.includes('/info/uj.example'))).toBe(false);

    // A lista a deduplikált darabszámot mutatja (5 bejegyzés, 6 tool)
    const lista = readFileSync(join(b.out, 'index.html'), 'utf8');
    expect(lista).toContain('/info/teljes.example');
    expect(lista).not.toContain('/info/www.teljes.example"');
    expect(lista).not.toContain('/info/uj.example"');

    // És a verify is ugyanezt látja
    const out = verify(b.out, catalogFile);
    expect(out).toContain('BUILD-KAPU: PASS');
    expect(out).toContain('5 publikált bejegyzés');
    expect(out).toContain('1 alias-URL');
    expect(out).toContain('uj.example');
  } finally {
    b.cleanup();
  }
});

test('az exportidő nem mérési idő: a felület a mérés dátumát mutatja', () => {
  const catalogFile = join(FIX, 'catalog-min.json');
  const b = build(catalogFile);
  try {
    // A fixture-ben a kettő szándékosan eltér:
    //   mérés (lastProbeAt) 2026-09-05T10:00Z, adatexport (generatedAt) 12:00Z
    // Ugyanaz a nap, de a mezőnek a MÉRÉSI dátumot kell mutatnia — ezért egy
    // eltérő napú exportot is ellenőrzünk a snapshot ideiglenes átírásával.
    const snapIndex = join(SNAP, 'index.json');
    const original = readFileSync(snapIndex, 'utf8');
    try {
      const parsed = JSON.parse(original);
      parsed.generatedAt = '2026-09-30T12:00:00.000Z';
      writeFileSync(snapIndex, JSON.stringify(parsed, null, 1) + '\n');
      const b2 = build(catalogFile);
      try {
        // A mérés dátuma csak a /meres oldalon áll.
        const measured = readFileSync(join(b2.out, 'meres/index.html'), 'utf8').replace(/<[^>]*>/g, '');
        expect(measured).toContain('Utolsó mérés: 2026. 09. 05.');
        expect(measured).not.toMatch(/Utolsó mérés: 2026\. 09\. 30\./);
        expect(verify(b2.out, catalogFile)).toContain('BUILD-KAPU: PASS');
      } finally {
        b2.cleanup();
      }
    } finally {
      // A fixture eredeti állapotát mindenképp visszaállítjuk.
      writeFileSync(snapIndex, original);
    }
    expect(readFileSync(snapIndex, 'utf8')).toBe(original);
  } finally {
    b.cleanup();
  }
});

test('az inaktív rekord adatlapja jelzi, hogy már nincs eszköz', () => {
  const catalogFile = join(FIX, 'catalog-min.json');
  const b = build(catalogFile);
  try {
    const html = readFileSync(detail(b.out, 'eltunt.example'), 'utf8');
    const text = html.replace(/<[^>]*>/g, ' ');
    expect(text).toContain('már nem találtunk eszközt');
    // A lista is jelzi.
    const lista = readFileSync(join(b.out, 'index.html'), 'utf8').replace(/<[^>]*>/g, ' ');
    expect(lista).toContain('A legutóbbi mérésnél már nem volt rajta eszköz.');
  } finally {
    b.cleanup();
  }
});

test('a `review` bejegyzés nem kap oldalt, és a verify ezt elfogadja', () => {
  const catalogFile = join(FIX, 'catalog-review.json');
  const b = build(catalogFile);
  try {
    expect(existsSync(detail(b.out, 'teljes.example'))).toBe(true);
    expect(existsSync(detail(b.out, 'www.teljes.example'))).toBe(true);
    expect(existsSync(detail(b.out, 'hianyos.example'))).toBe(false);
    const out = verify(b.out, catalogFile);
    expect(out).toContain('BUILD-KAPU: PASS');
    expect(out).toContain('1 felülvizsgálandó');
  } finally {
    b.cleanup();
  }
});

test('kereszthivatkozás az mcplist.hu-ra csak publikált párnál', () => {
  const dir = mkdtempSync(join(process.cwd(), '.tmp-build-'));
  const file = join(dir, 'mcplist.json');
  writeFileSync(file, JSON.stringify({ version: 1, entries: [
    { host: 'www.teljes.example', state: 'published' }, { host: 'hianyos.example', state: 'review' },
  ] }));
  const before = process.env.MCPLIST_CATALOG_FILE;
  process.env.MCPLIST_CATALOG_FILE = file;
  try {
    const b = build(join(FIX, 'catalog-min.json'));
    try {
      expect(readFileSync(detail(b.out, 'teljes.example'), 'utf8')).toContain('/info/www.teljes.example/">adatlap az mcplist.hu-n</a>');
      expect(readFileSync(detail(b.out, 'hianyos.example'), 'utf8')).not.toContain('data-cross');
      const url = 'https://mcplist.hu';
      const home = readFileSync(join(b.out, 'index.html'), 'utf8');
      expect(home).toContain(`<a href="${url}">mcplist.hu</a>-n</span> találod.`);
      expect(home).toContain(`<a href="${url}">mcplist.hu</a>-n</span>.</p>`);
      expect(readFileSync(join(b.out, 'mi-az-a-webmcp', 'index.html'), 'utf8')).toContain(`<th scope="col"><a href="${url}">mcplist.hu</a></th>`);
    } finally { b.cleanup(); }
  } finally {
    if (before === undefined) delete process.env.MCPLIST_CATALOG_FILE; else process.env.MCPLIST_CATALOG_FILE = before;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('hiányzó mcplist.hu-katalógusnál nincs mcplist.hu-ra mutató link, és a főcím-mondat kimarad', () => {
  const dir = mkdtempSync(join(process.cwd(), '.tmp-build-'));
  const file = join(dir, 'mcplist.json');
  writeFileSync(file, JSON.stringify({ version: 1, entries: [{ host: 'hianyos.example', state: 'review' }] }));
  // Két eset: nincs publikált tétel, és nincs is katalógusfájl.
  const cases = [file, join(dir, 'nincs-ilyen.json')];
  const before = process.env.MCPLIST_CATALOG_FILE;
  try {
    for (const catalog of cases) {
      process.env.MCPLIST_CATALOG_FILE = catalog;
      const b = build(join(FIX, 'catalog-min.json'));
      try {
        const html = readFileSync(join(b.out, 'index.html'), 'utf8');
        expect(html).not.toMatch(/href="https:\/\/mcplist/);
        expect(html).not.toContain('home-sister');
        expect(html).not.toContain('Szolgáltatást kapcsolnál');
        expect(readFileSync(detail(b.out, 'teljes.example'), 'utf8')).not.toContain('data-cross');
        // A táblázat fejlécében is sima szöveg, és nincs mcplist-link.
        const tabla = readFileSync(join(b.out, 'mi-az-a-webmcp', 'index.html'), 'utf8');
        expect(tabla).toContain('<th scope="col">mcplist.hu</th>');
        expect(tabla).not.toMatch(/href="https:\/\/mcplist/);
      } finally { b.cleanup(); }
    }
  } finally {
    if (before === undefined) delete process.env.MCPLIST_CATALOG_FILE; else process.env.MCPLIST_CATALOG_FILE = before;
    rmSync(dir, { recursive: true, force: true });
  }
});
