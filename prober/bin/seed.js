#!/usr/bin/env node
// G5 — seed-pipeline. Nyilvános `.hu` zónafájl NINCS (a nic.hu nem publikál),
// ezért a seed közelítés, két nyilvános rangsorból.
//
//   Tier A — Tranco top-1M `.hu` szelete → böngésző MINDEN domainre, előszűrés
//            nélkül, mert a magas értékű oldalakon nem vállalunk recall-veszteséget.
//   Tier B — DomCop top-10M `.hu` szelete a Tranco-halmazon KÍVÜL → statikus
//            előszűrő, és csak a kandidátok mennek böngészőbe.
//
// A letöltött archívumokat gyorsítótárazzuk (seeds/cache/), így az ismételt futás
// nem tölt le újra 119 MB-ot. `--refresh` kényszeríti az újratöltést.
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const readline = require('readline');
const { pipeline } = require('stream/promises');
const { Readable } = require('stream');

const ROOT = path.join(__dirname, '..', '..');
const SEEDS = path.join(ROOT, 'seeds');
const CACHE = path.join(SEEDS, 'cache');
const UA = process.env.USER_AGENT || 'WebMCPHU-Seed/0.1 (+https://webmcp.hu/meres)';
const REFRESH = process.argv.includes('--refresh');

const SOURCES = {
  tranco: { url: 'https://tranco-list.eu/top-1m.csv.zip', file: 'tranco-top-1m.csv.zip' },
  domcop: { url: 'https://openpagerank.keywordseverywhere.com/downloads/top10milliondomains.csv.zip', file: 'domcop-top-10m.csv.zip' },
};

async function download({ url, file }) {
  const dest = path.join(CACHE, file);
  if (fs.existsSync(dest) && !REFRESH) {
    const mb = (fs.statSync(dest).size / 1048576).toFixed(1);
    console.log(`  gyorsítótárból: ${file} (${mb} MB) — --refresh az újratöltéshez`);
    return dest;
  }
  console.log(`  letöltés: ${url}`);
  const res = await fetch(url, { headers: { 'user-agent': UA }, redirect: 'follow' });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  const tmp = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp));
  // Egy elköltözött URL HTML-oldalt ad 200-zal: ne írja felül a jó gyorsítótárat.
  const magic = Buffer.alloc(2);
  const fd = fs.openSync(tmp, 'r');
  fs.readSync(fd, magic, 0, 2, 0);
  fs.closeSync(fd);
  if (magic.toString() !== 'PK') {
    fs.unlinkSync(tmp);
    throw new Error(`${url} → nem zip (${res.headers.get('content-type')})`);
  }
  fs.renameSync(tmp, dest);
  console.log(`  kész: ${file} (${(fs.statSync(dest).size / 1048576).toFixed(1)} MB)`);
  return dest;
}

// A `.hu` hostok kiszedése. A két CSV formátuma eltér (Tranco: `rank,domain`
// CRLF-sorvégekkel; DomCop: idézőjeles mezők), ezért nem oszlop-indexre megyünk,
// hanem soronként megkeressük az első `.hu`-ra végződő mezőt. A FÁJL SORRENDJE
// rangsor-sorrend mindkettőnél, és ezt megtartjuk.
//
// A feldolgozás szándékosan Node-ban van, nem shell-pipeline-ban: az awk/grep
// programok idézőjelezése execFileSync-en át törékeny (élesben mindkettő elhasalt
// — a grep a CRLF-en, az awk a beágyazott idézőjeleken).
const HU_FIELD = /^[a-z0-9][a-z0-9.-]*\.hu$/;

function extractHu(zipPath, label) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const child = spawn('unzip', ['-p', zipPath], { stdio: ['ignore', 'pipe', 'pipe'] });
    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    const seen = new Set();
    const hosts = [];
    let lines = 0;

    rl.on('line', (line) => {
      lines++;
      for (const raw of line.split(',')) {
        const f = raw.replace(/["\r ]/g, '').toLowerCase();
        if (!f.endsWith('.hu') || !HU_FIELD.test(f)) continue;
        if (!seen.has(f)) { seen.add(f); hosts.push(f); }
        break;
      }
    });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    rl.on('close', () => {
      if (!hosts.length) {
        return reject(new Error(`${label}: 0 \`.hu\` host ${lines} sorból — formátumváltás? ${err.slice(0, 200)}`));
      }
      console.log(`  ${label}: ${hosts.length} egyedi \`.hu\` host ${lines.toLocaleString('hu')} sorból, rangsor-sorrendben (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
      resolve(hosts);
    });
    child.on('error', reject);
  });
}

(async () => {
  fs.mkdirSync(CACHE, { recursive: true });
  const runAt = new Date().toISOString();
  console.log(`Seed-pipeline — ${runAt}\n`);

  console.log('1. Tranco top-1M (Tier A alapja)');
  const trancoZip = await download(SOURCES.tranco);
  const tierA = await extractHu(trancoZip, 'Tranco');

  console.log('\n2. DomCop top-10M (Tier B alapja)');
  const domcopZip = await download(SOURCES.domcop);
  const domcopHu = await extractHu(domcopZip, 'DomCop');

  const inA = new Set(tierA);
  const tierB = domcopHu.filter((h) => !inA.has(h));
  console.log(`  Tier B: ${tierB.length} domain (a DomCop \`.hu\`-ból a Tranco-halmaz levonva)`);

  const files = {
    'tier-a.txt': tierA,
    'tier-b.txt': tierB,
  };
  for (const [name, list] of Object.entries(files)) {
    fs.writeFileSync(path.join(SEEDS, name), list.join('\n') + '\n');
  }

  const report = {
    runAt,
    tranco: { url: SOURCES.tranco.url, hu: tierA.length },
    domcop: { url: SOURCES.domcop.url, hu: domcopHu.length },
    tierA: tierA.length,
    tierB: tierB.length,
    total: tierA.length + tierB.length,
    overlap: domcopHu.length - tierB.length,
  };
  fs.writeFileSync(path.join(SEEDS, 'seed-report.json'), JSON.stringify(report, null, 1));

  console.log('\n--- ÖSSZEGZÉS ---');
  console.log(`Tier A (Tranco \`.hu\`, böngésző mindenre):  ${String(report.tierA).padStart(6)}`);
  console.log(`Tier B (DomCop maradék, előszűrő után):    ${String(report.tierB).padStart(6)}`);
  console.log(`Összes mérendő domain:                     ${String(report.total).padStart(6)}`);
  console.log(`Átfedés (DomCop ∩ Tranco):                 ${String(report.overlap).padStart(6)}`);
  console.log(`\nseeds/tier-a.txt · seeds/tier-b.txt · seeds/seed-report.json`);
})().catch((err) => { console.error('végzetes hiba:', err.message); process.exit(2); });
