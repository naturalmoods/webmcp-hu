#!/usr/bin/env node
// A snapshot kiírása a repóba. A `snapshot/` verziózva van, ezért:
//   * ingyen kapunk idősort a magyar WebMCP-állapotról (heti diff a git-logban),
//   * a Pages build magától indul push-ra (deploy-hook nem kell),
//   * nyílt adatkészletként is használható.
//
// Használat: node bin/export.js [--out <könyvtár>]
'use strict';

const fs = require('fs');
const path = require('path');
const { loadConfig } = require('../src/config');
const { SqliteSink } = require('../src/sinks/sqlite');
const { build } = require('../src/snapshot');
const { csvEsc } = require('../src/csv');

const argv = process.argv.slice(2);
const outIdx = argv.indexOf('--out');
const OUT = outIdx >= 0 ? argv[outIdx + 1] : path.join(__dirname, '..', '..', 'snapshot');

(async () => {
  const cfg = loadConfig();
  const sink = new SqliteSink(cfg.dbPath);
  const snap = build({
    sites: sink.allSites(),
    tools: sink.allTools(),
    scans: sink.latestScans(),
    runs: sink.allRuns(),
  });
  sink.close();

  fs.mkdirSync(path.join(OUT, 'sites'), { recursive: true });

  // index.json — lista és statisztika, toolok NÉLKÜL (ez hajtja a /regiszter oldalt)
  const index = { ...snap, sites: snap.sites.map(({ tools, ...rest }) => rest) };
  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index, null, 1) + '\n');

  // sites/<host>.json — részletek toolokkal (ez hajtja a /regiszter/:host oldalakat)
  const stale = new Set(fs.readdirSync(path.join(OUT, 'sites')).filter((f) => f.endsWith('.json')));
  for (const site of snap.sites) {
    const file = `${site.host}.json`;
    stale.delete(file);
    fs.writeFileSync(path.join(OUT, 'sites', file), JSON.stringify(site, null, 1) + '\n');
  }
  // Ami kiesett a snapshotból, annak a fájlja se maradjon ott.
  for (const f of stale) fs.unlinkSync(path.join(OUT, 'sites', f));

  // sites.csv — lapos nézet az adatkészlet-használathoz
  const cols = ['host', 'status', 'kind', 'platform', 'lang', 'surface', 'toolCount', 'firstHitAt', 'lastHitAt', 'lastProbeAt', 'title'];
  const csv = [cols.join(',')];
  for (const s of snap.sites) {
    csv.push(cols.map((c) => csvEsc(c === 'platform' ? s.platform.join('+') : s[c])).join(','));
  }
  fs.writeFileSync(path.join(OUT, 'sites.csv'), csv.join('\n') + '\n');

  const size = (f) => (fs.statSync(path.join(OUT, f)).size / 1024).toFixed(0) + ' KB';
  const siteBytes = snap.sites.reduce((a, s) => a + fs.statSync(path.join(OUT, 'sites', `${s.host}.json`)).size, 0);
  console.log(`snapshot v${snap.version} — ${snap.generatedAt}`);
  console.log(`  index.json   ${size('index.json')} · ${snap.sites.length} oldal (${snap.stats.live} élő)`);
  console.log(`  sites/       ${snap.sites.length} fájl, ${(siteBytes / 1024).toFixed(0)} KB`);
  console.log(`  sites.csv    ${size('sites.csv')}`);
  console.log(`  jelleg: ${JSON.stringify(snap.stats.kinds)} · toolok: ${snap.stats.tools.live}`);
  console.log(`  lefedettség: ${JSON.stringify(snap.stats.coverage)}`);
  console.log(`→ ${path.relative(process.cwd(), OUT)}`);
})().catch((err) => { console.error('végzetes hiba:', err); process.exit(2); });
