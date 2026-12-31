// A build ellenőrzése a katalógus és a snapshot ellen:
// nem stílust ellenőriz, hanem hogy az adat átment-e a buildbe — és hogy a
// deduplikáció nem törte-e el sem a számokat, sem a régi URL-eket.
//
// A darabszámok szándékosan a katalógusból jönnek, nincs beégetett elvárt érték.
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const DIST = process.env.DIST_DIR ?? process.env.OUT_DIR ?? 'dist';
const SNAP = process.env.SNAPSHOT_DIR ?? join('..', 'snapshot');

// Előfeltételek, érthető üzenettel — ne nyers ENOENT-tel álljon meg.
if (!existsSync(join(SNAP, 'index.json'))) {
  console.error(
    `❌ Nincs snapshot: ${resolve(SNAP, 'index.json')} nem létezik.\n` +
    `   Előállítás: cd prober && node bin/export.js — vagy SNAPSHOT_DIR-rel add meg a helyét.`
  );
  process.exit(1);
}
if (!existsSync(join(DIST, 'index.html'))) {
  console.error(`❌ Nincs build: ${resolve(DIST, 'index.html')} nem létezik. Futtasd: npm run build`);
  process.exit(1);
}

const catalog = await import('./src/lib/catalog.ts');
const index = JSON.parse(readFileSync(join(SNAP, 'index.json'), 'utf8'));

// Az Astro HTML-escape-eli a szövegeket, és többféle entitást használhat.
// Ezért nem a keresett szöveget escape-eljük, hanem a HTML-t fejtjük vissza
// nyers szövegre — így a összehasonlítás nem az escape-formán bukik el.
const ENTITIES = {
  '&amp;': '&', '&#38;': '&', '&lt;': '<', '&#60;': '<', '&gt;': '>', '&#62;': '>',
  '&quot;': '"', '&#34;': '"', '&apos;': "'", '&#39;': "'", '&nbsp;': ' ',
};
const plainText = (html) =>
  html
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp|#38|#60|#62|#34|#39);/g, (m) => ENTITIES[m] ?? m);

const fail = [];
const ok = (cond, msg) => { if (!cond) fail.push(msg); };
const read = (p) => readFileSync(join(DIST, p), 'utf8');
const page = (host) => join(DIST, 'info', host, 'index.html');

// 0. A katalógus formai hibái
const catErrors = catalog.validateCatalog();
for (const e of catErrors) fail.push(`katalógus: ${e}`);

const published = catalog.publishedSites();
const all = catalog.catalogSites();
const stats = catalog.catalogStats();
const aliasHosts = new Set(published.flatMap((s) => s.aliases));

// 1. Kötelező oldalak
for (const p of ['index.html', 'meres/index.html', 'mi-az-a-webmcp/index.html', 'bekuldes/index.html', '404.html', 'robots.txt', 'sitemap-index.xml', '_headers']) {
  ok(existsSync(join(DIST, p)), `hiányzó kimenet: ${p}`);
}
// A régi prober UA-ja a /prober címre mutat: annak a /meres-re kell vezetnie.
ok(existsSync(join(DIST, 'prober/index.html')) && read('prober/index.html').includes('/meres'), 'a /prober nem irányít a /meres-re');

// 2. Minden PUBLIKÁLT katalógusbejegyzésnek van kanonikus adatlapja a saját adatával
let checked = 0;
for (const s of published) {
  if (!existsSync(page(s.host))) { fail.push(`nincs adatlapja: ${s.host}`); continue; }
  const html = read(join('info', s.host, 'index.html'));
  const { tools } = catalog.catalogSiteDetail(s.host);
  const live = tools.filter((t) => !t.removedAt);

  ok(html.includes(s.host), `${s.host}: a kanonikus host nem szerepel az oldalon`);
  ok(html.includes('<html lang="hu"'), `${s.host}: nem hu a lang`);
  ok(
    html.includes(`<link rel="canonical" href="https://webmcp.hu/info/${s.host}/"`),
    `${s.host}: a canonical nem a saját kanonikus útvonalára mutat`
  );
  ok(!html.includes('name="robots" content="noindex'), `${s.host}: kanonikus adatlap noindexszel`);
  ok(html.includes(`href="${s.measured.url}"`), `${s.host}: a külső webhelylink nem szerepel az adatlapon`);
  // A tool-nevek tényleg kimentek-e a HTML-be (az összevont halmazból)
  for (const t of live.slice(0, 4)) {
    ok(html.includes(t.name), `${s.host}: a(z) "${t.name}" tool nem szerepel az oldalon`);
  }
  ok(
    s.measured.toolCount === live.length,
    `${s.host}: a mért toolCount (${s.measured.toolCount}) nem egyezik az összevont élő toolokkal (${live.length})`
  );
  // A kurált tartalom tényleg kimegy-e
  const text = plainText(html);
  ok(text.includes(s.curated.displayName), `${s.host}: a megjelenítési név nem szerepel az oldalon`);
  ok(text.includes(s.curated.description), `${s.host}: a magyar leírás nem szerepel az oldalon`);
  ok(text.includes(s.curated.category), `${s.host}: a kategória nem szerepel az oldalon`);
  checked++;
}

// 3. Az alias-URL-ek élnek, nem indexelhetők, és a kanonikusra mutatnak
for (const s of published) {
  for (const a of s.aliases) {
    if (!existsSync(page(a))) { fail.push(`alias-adatlap nem él: ${a}`); continue; }
    const html = read(join('info', a, 'index.html'));
    ok(
      html.includes(`<link rel="canonical" href="https://webmcp.hu/info/${s.host}/"`),
      `${a}: az alias canonicalja nem a(z) ${s.host} adatlapjára mutat`
    );
    ok(html.includes('name="robots" content="noindex'), `${a}: az alias oldal indexelhető`);
    ok(html.includes(`/info/${s.host}/`), `${a}: nincs benne link a kanonikus adatlapra`);
  }
}

// 4. Egyetlen régi adatlapcím se törjön el: minden snapshot-rekord hostjának
//    legyen oldala — kivéve amit szándékosan nem publikálunk.
const covered = new Map();
for (const s of all) for (const src of s.sources) covered.set(src, s);
for (const rec of index.sites) {
  const entry = covered.get(rec.host);
  if (!entry) {
    // Nem publikáljuk: ilyenkor oldala se legyen (véletlen publikálás elleni kapu).
    ok(!existsSync(page(rec.host)), `${rec.host}: nincs katalógusbejegyzése, mégis van oldala`);
    continue;
  }
  if (entry.curated.state !== 'published') {
    ok(!existsSync(page(rec.host)), `${rec.host}: \`review\` állapotú bejegyzés, mégis van oldala`);
    continue;
  }
  ok(existsSync(page(rec.host)), `${rec.host}: snapshot-rekord, de nincs elérhető adatlapja`);
}

const norm = (x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// 5. A katalógus listáján (főoldal) a
//    publikált halmaz szerepel, aliasokra hivatkozás nélkül.
for (const listPage of ['index.html']) {
  const lista = read(listPage);
  const listaText = plainText(lista);
  for (const s of published) {
    ok(lista.includes(`/info/${s.host}/"`), `${listPage}: nem hivatkozik rá: ${s.host}`);
    // A sorban látszik: név és magyar leírás. A domain, a kategória és a
    // képességek a keresőindexben vannak — rájuk keresve a sor megtalálható.
    ok(listaText.includes(s.curated.displayName), `${listPage}: ${s.host} neve nem szerepel`);
    ok(listaText.includes(s.curated.description), `${listPage}: ${s.host} leírása nem szerepel`);
    const idx = lista.match(new RegExp(`data-host="${s.host.replace(/\./g, '\\.')}" data-index="([^"]*)"`))?.[1] ?? '';
    for (const needle of [s.host, s.curated.category, ...s.capabilities.map((c) => c.label)]) {
      ok(idx.includes(norm(needle)), `${listPage}: ${s.host} keresőindexéből hiányzik: ${needle}`);
    }
    // A listakártya csak a saját adatlapra mutat; a külső link az adatlapon marad.
    ok(!lista.includes(`href="${s.measured.url}"`), `${listPage}: ${s.host} külső linkje közvetlenül szerepel a katalógusban`);
  }
  for (const a of aliasHosts) {
    ok(!lista.includes(`/info/${a}/"`), `${listPage}: alias-hostra hivatkozik: ${a}`);
  }
  // A motor/felület csak az adatlapon szerepel, a listában nem.
  for (const needle of ['modelContext', 'platform-adapter', 'registerTool']) {
    ok(!listaText.includes(needle), `${listPage}: technikai motoradat került a listába („${needle}”)`);
  }
  // Az alapértelmezett sorrend semleges: megjelenítési név szerint.
  const order = [...lista.matchAll(/href="\/info\/([^"/]+)\/"/g)].map((m) => m[1]);
  const firstSeen = [];
  for (const h of order) if (!firstSeen.includes(h)) firstSeen.push(h);
  const expected = published.map((s) => s.host);
  ok(
    firstSeen.join(',') === expected.join(','),
    `${listPage}: a lista sorrendje nem a semleges névsorrend`
  );
}
const lista = read('index.html');
const listaPlain = plainText(lista);
// A tool-összeg a magyarázó oldalon áll; a főoldal csak az oldalszámot mutatja.
ok(plainText(read('mi-az-a-webmcp/index.html')).includes(String(stats.tools)), `a magyarázó oldalon nem szerepel a deduplikált tool-összeg (${stats.tools})`);
ok(listaPlain.includes(String(stats.sites)), `a főoldalon nem szerepel a deduplikált oldalszám (${stats.sites})`);
// Feliratozott kereső, nem csak placeholder.
for (const listPage of ['index.html']) {
  const html = read(listPage);
  ok(
    /<label[^>]*for="katalogus-kereso"[^>]*>/.test(html),
    `${listPage}: a keresőnek nincs <label>-je`
  );
  ok(
    !/<label[^>]*for="katalogus-kereso"[^>]*class="[^"]*sr-only/.test(html),
    `${listPage}: a kereső felirata rejtett`
  );
  ok(html.includes('<noscript>'), `${listPage}: nincs <noscript> tájékoztatás a szűrésről`);
}
// A régi /regiszter csak átirányítás a főoldalra: nem kanonikus, és noindex.
const regiszterHtml = read(join('regiszter', 'index.html'));
ok(
  regiszterHtml.includes('<link rel="canonical" href="https://webmcp.hu/"'),
  '/regiszter: a canonical nem a főoldalra mutat'
);
ok(
  regiszterHtml.includes('name="robots" content="noindex'),
  '/regiszter: indexelhető, pedig a katalógus kanonikus helye a főoldal'
);

// 6. Sitemap: csak kanonikus adatlap, duplikáció nélkül
const sitemap = read('sitemap-0.xml');
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
ok(new Set(locs).size === locs.length, `a sitemapben duplikált URL van (${locs.length} → ${new Set(locs).size})`);
for (const s of published) {
  ok(locs.includes(`https://webmcp.hu/info/${s.host}/`), `a sitemapből hiányzik: ${s.host}`);
}
for (const a of aliasHosts) {
  ok(!locs.some((l) => l.includes(`/info/${a}/`)), `a sitemapben alias-URL van: ${a}`);
}
ok(locs.includes('https://webmcp.hu/'), 'a sitemapből hiányzik a főoldal');
ok(
  !locs.some((l) => /\/info\/?$/.test(new URL(l).pathname)),
  'a sitemapben szerepel a nem kanonikus /regiszter'
);

// 6.5 Túlzó vagy elavult állítás ne maradjon a publikált felületen.
//
// A `saját implementáci…` kifejezés nincs teljesen kitiltva: a módszertani
// szövegben pont azt magyarázzuk el, hogy a felismerés hiánya NEM jelenti.
// Ezért mondatszinten ellenőrzünk: ahol előfordul, ott tagadásban kell állnia.
const BANNED_SENTENCE = [
  ['saját implementáci', 'a „saját implementáció” csak tagadásban állhat: nem következik a `custom` jellegből'],
];
const BANNED_ANY = [
  ['hetente', 'heti frissítés ígérete — a mérést kézzel indítjuk'],
  ['heti idősor', 'heti idősor ígérete'],
  ['hetente egyszer', 'heti mérés ígérete'],
];
const surfacePages = ['index.html', 'meres/index.html', 'mi-az-a-webmcp/index.html', '404.html'];
for (const s of published) surfacePages.push(join('info', s.host, 'index.html'));
for (const p of surfacePages) {
  const text = plainText(read(p));
  const lower = text.toLowerCase();
  for (const [needle, why] of BANNED_ANY) {
    ok(!lower.includes(needle), `${p}: túlzó/elavult állítás — ${why}`);
  }
  for (const [needle, why] of BANNED_SENTENCE) {
    for (const sentence of text.split(/(?<=[.!?])\s+/)) {
      if (!sentence.toLowerCase().includes(needle)) continue;
      ok(/\bnem\b/i.test(sentence), `${p}: túlzó állítás — ${why}: "${sentence.trim().slice(0, 120)}"`);
    }
  }
}

// 6.6 Az exportidő nem mérési idő: a „Utolsó mérés" a mérési dátumot mutassa
const huDate = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}. ${String(d.getMonth() + 1).padStart(2, '0')}. ${String(d.getDate()).padStart(2, '0')}.`;
};
if (stats.measuredAt) {
  for (const p of ['index.html', 'meres/index.html']) {
    const wanted = huDate(stats.measuredAt);
    const html = read(p);
    const m = html.match(/Utolsó mérés:\s*(?:<[^>]*>\s*)*([^<·]*)/);
    ok(m && m[1].trim().startsWith(wanted), `${p}: az „Utolsó mérés" nem a mérési dátumot (${wanted}) mutatja`);
  }
}

// 7. Nincs feloldatlan sablon-maradvány
for (const p of ['index.html', 'meres/index.html']) {
  const html = read(p);
  ok(!/undefined|NaN|\[object Object\]/.test(html), `${p}: feloldatlan érték (undefined / NaN / [object Object])`);
}

console.log(
  `katalógus: ${published.length} publikált bejegyzés (${stats.tools} tool, ${stats.categories.length} kategória) · ` +
  `${aliasHosts.size} alias-URL · ${all.length - published.length} felülvizsgálandó · ` +
  `${index.sites.length} snapshot-rekord · sitemap URL: ${locs.length}\n` +
  `mérés: ${stats.measuredAt} · adatexport: ${index.generatedAt}`
);
if (stats.uncoveredRecords.length) {
  console.log(
    `\nFELÜLVIZSGÁLANDÓ: ${stats.uncoveredRecords.length} snapshot-rekord nincs a katalógusban, ` +
    `ezért NEM publikáljuk:\n  ` + stats.uncoveredRecords.join('\n  ') +
    `\n  Bejegyzés készítése: node catalog-tool.mjs --seed`
  );
}
if (fail.length) {
  console.error(`\n❌ ${fail.length} hiba:`);
  for (const f of fail.slice(0, 25)) console.error('  - ' + f);
  if (fail.length > 25) console.error(`  … és további ${fail.length - 25}`);
  process.exit(1);
}
console.log('\n*** BUILD-KAPU: PASS — a katalógus adata átment a buildbe, a régi URL-ek élnek ***');
