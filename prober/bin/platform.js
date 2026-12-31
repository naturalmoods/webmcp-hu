#!/usr/bin/env node
// Funnel C futtató — platform × WebMCP kereszttábla magyar domaineken.
//
// A kérdés, amit megválaszol: a `homelux.hu` találat egyedi eset, vagy a
// Shopify (és esetleg a ShopRenter / UNAS) minden áruházának adja az adaptert?
// Ha platform-szintű, akkor nem 33 ezer domaint kell böngészővel mérni.
//
// Használat: node bin/platform.js <seed-fájl...> [--limit N] [--offset N]
'use strict';

const fs = require('fs');
const path = require('path');
const { loadConfig } = require('../src/config');
const { analyze, fetchCapped } = require('../src/platform');
const { checkRobots } = require('../src/robots');
const { scoreHungarian } = require('../src/hungarian');
const { resolveHosts, makeLookup } = require('../src/dns');
const { SqliteSink } = require('../src/sinks/sqlite');

const ROOT = path.join(__dirname, '..');
const argv = process.argv.slice(2);
const num = (flag, d) => { const i = argv.indexOf(flag); return i < 0 ? d : Number(argv[i + 1]); };
const files = argv.filter((a) => !a.startsWith('--') && !/^\d+$/.test(a));
const LIMIT = num('--limit', 0);
const OFFSET = num('--offset', 0);
const NO_DB = argv.includes('--no-db');
const IMPORT = (() => { const i = argv.indexOf('--import'); return i < 0 ? null : argv[i + 1]; })();

fs.mkdirSync(path.join(ROOT, 'out'), { recursive: true });

async function one(host, cfg) {
  const url = `https://${host}`;
  const t0 = Date.now();
  const out = { host, url, status: null, platforms: [], webmcp: [], lang: null, title: null, hu: null, bytes: 0, truncated: false, error: null, ms: 0 };

  const robots = await checkRobots(url, cfg);
  if (!robots.allowed) {
    out.error = robots.reason;
    out.status = robots.dead ? 'dead' : 'blocked';
    out.ms = Date.now() - t0;
    return out;
  }

  const r = await fetchCapped(url, { userAgent: cfg.userAgent, timeoutMs: cfg.prefilterTimeoutMs, lookup: cfg.lookup });
  out.bytes = r.bytes || 0;
  out.truncated = !!r.truncated;
  if (r.html == null) {
    out.error = r.error || `http-${r.status}`;
    out.status = 'error';
    out.ms = Date.now() - t0;
    return out;
  }

  const a = analyze(r.html);
  out.platforms = a.platforms;
  out.webmcp = a.webmcp;
  out.strength = a.strength;
  out.lang = a.lang;
  out.title = a.title;
  out.status = a.strength === 'strong' ? 'signal' : a.strength === 'weak' ? 'mention' : 'clean';
  const v = scoreHungarian([a.title, a.description].filter(Boolean).join(' '), { host, lang: a.lang });
  out.hu = v.hungarian;
  out.ms = Date.now() - t0;
  return out;
}

(async () => {
  const cfg = loadConfig();

  // Mentett futás visszatöltése az adatbázisba, új mérés nélkül.
  if (IMPORT) {
    const saved = JSON.parse(fs.readFileSync(IMPORT, 'utf8'));
    const runId = saved.runId || `${(saved.ranAt || new Date().toISOString()).replace(/\.\d+Z$/, 'Z')}/platform`;
    const sink = new SqliteSink(cfg.dbPath);
    sink.startRun({ runId, tier: 'platform', seeded: saved.hosts || saved.results.length, notes: `import: ${path.basename(IMPORT)}` });
    const n = sink.writePlatformScans(runId, saved.results);
    sink.finishRun({ runId, status: 'done' });
    console.log(`${n} platform-megfigyelés betöltve (futás: ${runId}) → ${cfg.dbPath}`);
    sink.close();
    return;
  }

  if (!files.length) { console.error('használat: node bin/platform.js <seed-fájl...> [--limit N] [--offset N] [--no-db] | --import <mentett.json>'); process.exit(2); }

  let hosts = [];
  for (const f of files) {
    hosts.push(...fs.readFileSync(f, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean));
  }
  hosts = [...new Set(hosts)];
  if (OFFSET) hosts = hosts.slice(OFFSET);
  if (LIMIT) hosts = hosts.slice(0, LIMIT);

  const conc = cfg.prefilterConcurrency;
  console.log(`Funnel C — platform-pass · ${hosts.length} domain · ${conc} szál · 1 kérés/domain, 400 KB plafon`);
  console.log(`UA: ${cfg.userAgent}`);

  // DNS-előpassz: a halott domainekre ne próbáljunk HTTP-t, és ne blokkolják a
  // HTTP-szálakat DNS-timeouttal. Lásd src/dns.js a párhuzamossági limit okáról.
  let dead = [];
  let dnsMap = new Map();
  if (!cfg.skipDns) {
    console.log(`\nDNS-előpassz (${cfg.dnsServers ? cfg.dnsServers.join(',') : 'rendszer-resolver'}, max 25 szál)…`);
    const dns = await resolveHosts(hosts, cfg, (p) =>
      console.log(`  ${p.done}/${p.total} · ${p.rate.toFixed(0)} host/s · hátra ${Math.round((p.total - p.done) / p.rate / 60)} perc`));
    dead = dns.dead;
    dnsMap = dns.map;
    console.log(`  élő ${dns.alive.length} · halott ${dead.length} (${Math.round((dead.length / hosts.length) * 100)}%) · ${(dns.wallMs / 1000).toFixed(0)}s`);
    fs.writeFileSync(path.join(ROOT, 'out', 'dns-dead.txt'), dead.join('\n') + '\n');
    hosts = dns.alive;
  }
  // A HTTP-réteg innentől a mi feloldott IP-inket használja, nem a getaddrinfo-t
  // (mérve: az 0,9 lookup/s, vagy 3,6/s ~50% hamis hibával — lásd src/httpx.js).
  cfg.lookup = makeLookup(dnsMap, cfg);
  console.log('');

  const queue = [...hosts];
  const results = [];
  const t0 = Date.now();
  let signals = 0;

  const workers = Array.from({ length: conc }, async () => {
    while (queue.length) {
      const host = queue.shift();
      const r = await one(host, cfg);
      results.push(r);
      if (r.strength === 'strong') {
        signals++;
        console.log(`  ★ JEL ${r.host} [${r.platforms.join('+') || 'ismeretlen platform'}] ${r.webmcp.join(',')} lang=${r.lang || '?'}`);
      } else if (r.strength === 'weak') {
        console.log(`  · említés ${r.host} [${r.platforms.join('+') || '?'}] ${r.webmcp.join(',')}`);
      }
      if (results.length % 500 === 0) {
        const rate = results.length / ((Date.now() - t0) / 1000);
        console.log(`  ${results.length}/${hosts.length} · ${signals} jel · ${rate.toFixed(1)} domain/s · hátra ${Math.round((hosts.length - results.length) / rate / 60)} perc`);
      }
    }
  });
  await Promise.all(workers);

  const wall = (Date.now() - t0) / 1000;

  // --- kereszttábla: platform × WebMCP-jel ---
  const byPlatform = new Map();
  const bump = (p, key) => {
    if (!byPlatform.has(p)) byPlatform.set(p, { total: 0, signal: 0, mention: 0, adapter: 0, truncated: 0, hu: 0 });
    byPlatform.get(p)[key]++;
  };
  for (const r of results) {
    const list = r.platforms.length ? r.platforms : ['(nem azonosított)'];
    for (const p of list) {
      bump(p, 'total');
      if (r.strength === 'strong') bump(p, 'signal');
      if (r.strength === 'weak') bump(p, 'mention');
      if (r.webmcp.includes('shopify-adapter')) bump(p, 'adapter');
      if (r.truncated) bump(p, 'truncated');
      if (r.hu) bump(p, 'hu');
    }
  }

  console.log(`\n=== PLATFORM × WEBMCP-JEL ===`);
  console.log('| platform | domain | erős jel | adapter | említés | magyar | levágott |');
  console.log('|---|---:|---:|---:|---:|---:|---:|');
  for (const [p, s] of [...byPlatform.entries()].sort((a, b) => b[1].total - a[1].total)) {
    if (s.total < 3 && !s.signal) continue;
    console.log(`| ${p} | ${s.total} | **${s.signal}** | ${s.adapter} | ${s.mention || 0} | ${s.hu} | ${s.truncated} |`);
  }

  const st = { 'dns-halott': dead.length };
  for (const r of results) st[r.status] = (st[r.status] || 0) + 1;
  const mb = results.reduce((a, r) => a + r.bytes, 0) / 1048576;
  console.log(`\nstátusz: ${JSON.stringify(st)}`);
  console.log(`átvitel: ${(results.length / wall).toFixed(1)} domain/s · ${wall.toFixed(0)}s · ${mb.toFixed(0)} MB összesen (${Math.round((mb * 1024) / results.length)} KB/domain)`);

  const candidates = results.filter((r) => r.strength === 'strong')
    .map((r) => ({ host: r.host, url: r.url, why: `platform:${r.platforms.join('+')}|${r.webmcp.join(',')}`, expectTools: true }));
  const runId = `${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}/platform`;
  if (!NO_DB) {
    const sink = new SqliteSink(cfg.dbPath);
    sink.startRun({ runId, tier: 'platform', seeded: hosts.length + dead.length });
    // A DNS-halott hostok is megfigyelések: a lefedettség része, hogy megnéztük őket.
    sink.writePlatformScans(runId, [
      ...results,
      ...dead.map((host) => ({ host, status: 'dns-halott', platforms: [], webmcp: [], error: 'dns' })),
    ]);
    sink.finishRun({ runId, status: 'done' });
    sink.close();
    console.log(`\n${results.length + dead.length} megfigyelés az adatbázisba (futás: ${runId})`);
  }

  const tag = files.map((f) => path.basename(f, '.txt')).join('+');
  const candFile = path.join(ROOT, '..', 'seeds', `platform-${tag}-candidates.json`);
  fs.writeFileSync(candFile, JSON.stringify(candidates, null, 1));
  const mentions = results.filter((r) => r.strength === 'weak')
    .map((r) => ({ host: r.host, url: r.url, why: `${r.platforms.join('+')}|${r.webmcp.join(',')}`, title: r.title }));
  fs.writeFileSync(path.join(ROOT, '..', 'seeds', `platform-${tag}-mentions.json`), JSON.stringify(mentions, null, 1));
  console.log(`${mentions.length} említés (nem kandidát) → seeds/platform-${tag}-mentions.json`);
  fs.writeFileSync(path.join(ROOT, 'out', `platform-${tag}.json`), JSON.stringify({ ranAt: new Date().toISOString(), runId, wall, hosts: hosts.length, dead: dead.length, results }, null, 1));
  console.log(`\n${candidates.length} kandidát → ${path.relative(process.cwd(), candFile)}`);
})().catch((err) => { console.error('végzetes hiba:', err); process.exit(2); });
