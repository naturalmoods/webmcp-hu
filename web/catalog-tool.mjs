#!/usr/bin/env node
// Katalógus-segédeszköz. Két dolgot tud, és egyik sem dönt helyettünk:
//
//   node catalog-tool.mjs            duplikációjelöltek + katalógusban nem szereplő rekordok
//   node catalog-tool.mjs --seed     a nem szereplő rekordokhoz ÖNÁLLÓ bejegyzést fűz
//
// Az összevonás (alias-hozzárendelés) szándékosan kézi művelet: a jelölt csak
// jelölt, az `aliases` + `aliasBasis` beírása emberi döntés. A `--seed` ezért
// soha nem von össze, csak külön bejegyzést hoz létre.
//
// A duplikációjelölt alapja NEM a domainhasonlóság, hanem a mérés saját
// bizonyítéka: a rekord `url` mezője a mérés *végleges* URL-je (átirányítások
// után). Ha két rekord végleges URL-jének hostja azonos, ugyanazt a lapot mértük.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SNAP = process.env.SNAPSHOT_DIR ?? join(process.cwd(), '..', 'snapshot');
const CATALOG = process.env.CATALOG_FILE ?? join(process.cwd(), 'src', 'data', 'catalog.json');
const seed = process.argv.includes('--seed');

const snap = JSON.parse(readFileSync(join(SNAP, 'index.json'), 'utf8'));
const catalog = existsSync(CATALOG)
  ? JSON.parse(readFileSync(CATALOG, 'utf8'))
  : { version: 1, entries: [] };

const finalHost = (s) => {
  try { return new URL(s.url).host.toLowerCase(); } catch { return null; }
};

// 1. Duplikációjelöltek: a mért végleges host szerinti csoportok.
const groups = new Map();
for (const s of snap.sites) {
  const key = finalHost(s) ?? `<hibás url: ${s.url}>`;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(s.host);
}

// Amit a katalógus már összevont.
const merged = new Map();
for (const e of catalog.entries) {
  for (const src of e.sources ?? [e.host]) merged.set(src, e.host);
}

const candidates = [...groups].filter(([, hosts]) => hosts.length > 1).sort();
console.log(`duplikációjelöltek (${candidates.length} csoport):`);
for (const [target, hosts] of candidates) {
  const owners = new Set(hosts.map((h) => merged.get(h) ?? '—'));
  const done = owners.size === 1 && !owners.has('—');
  console.log(`  ${done ? '✓ összevonva' : '· JELÖLT     '} → ${target}`);
  for (const h of hosts.sort()) {
    console.log(`      ${h.padEnd(26)} katalógus: ${merged.get(h) ?? 'nincs'}`);
  }
}

// 2. Katalógusban nem szereplő rekordok — ezek NEM publikálódnak.
const uncovered = snap.sites.map((s) => s.host).filter((h) => !merged.has(h)).sort();
console.log(`\nkatalógusban nem szereplő snapshot-rekord: ${uncovered.length}`);
for (const h of uncovered) console.log(`  ${h}`);
if (uncovered.length && !seed) {
  console.log('\nEzek nem jelennek meg a publikált katalógusban. Bejegyzés készítése:');
  console.log('  node catalog-tool.mjs --seed   (önálló bejegyzésként, összevonás nélkül)');
}

// 3. Elavult bejegyzések: olyan `sources`, ami már nincs a snapshotban.
const snapHosts = new Set(snap.sites.map((s) => s.host));
const stale = [];
for (const e of catalog.entries) {
  for (const src of e.sources ?? [e.host]) if (!snapHosts.has(src)) stale.push(`${e.host} → ${src}`);
}
console.log(`\nelavult \`sources\` (nincs a snapshotban): ${stale.length}`);
for (const s of stale) console.log(`  ${s}`);

if (!seed) process.exit(0);

// --seed: önálló bejegyzés minden nem szereplő ÉLŐ rekordhoz, üres kurált mezőkkel,
// `review` állapotban: a név, leírás és kategória kitöltése emberi feladat.
const live = new Set(snap.sites.filter((s) => s.status === 'live').map((s) => s.host));
const added = uncovered.filter((h) => live.has(h));
for (const host of added) {
  catalog.entries.push({
    host,
    aliases: [],
    aliasBasis: null,
    sources: [host],
    displayName: null,
    description: null,
    category: null,
    huRelevance: null,
    capabilities: [],
    state: 'review',
    stateNote: `Új jelölt (${new Date().toISOString().slice(0, 10)}, automatikus felvétel): a név, a leírás és a kategória kézi kitöltésre vár.`,
  });
}
catalog.version ??= 1;
catalog.entries.sort((a, b) => a.host.localeCompare(b.host, 'hu'));
writeFileSync(CATALOG, JSON.stringify(catalog, null, 2) + '\n');
console.log(`\n→ ${resolve(CATALOG)}: ${added.length} új bejegyzés, összesen ${catalog.entries.length}`);
