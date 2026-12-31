#!/usr/bin/env node
// A prober fő belépési pontja. Bemenet: seed-lista (soronként egy host) vagy
// kandidát-JSON (`[{host,url,expectTools}]`). Kimenet: a beállított sink
// (alap: lokális SQLite a D1-lel azonos sémán).
//
// Használat:
//   node bin/probe.js <fájl> [limit]
//   TIER=A SINK=sqlite node bin/probe.js ../seeds/tier-a.txt
'use strict';

const fs = require('fs');
const path = require('path');
const { loadConfig } = require('../src/config');
const { runProbe } = require('../src/runner');
const { SqliteSink } = require('../src/sinks/sqlite');
const { JsonlSink } = require('../src/sinks/jsonl');
const { resolveHosts, makeLookup } = require('../src/dns');

function loadTargets(file, limit) {
  const raw = fs.readFileSync(file, 'utf8');
  let targets;
  if (file.endsWith('.json')) {
    targets = JSON.parse(raw).map((t) => ({
      host: t.host, url: t.url || `https://${t.host}`, expectTools: t.expectTools !== false,
    }));
  } else {
    targets = raw.split('\n').map((s) => s.trim()).filter(Boolean)
      .map((host) => ({ host, url: `https://${host}` }));
  }
  return limit ? targets.slice(0, limit) : targets;
}

function makeSink(cfg) {
  if (cfg.sink === 'jsonl') return new JsonlSink(cfg.jsonlPath || path.join(__dirname, '..', 'out', 'probe.jsonl'));
  return new SqliteSink(cfg.dbPath);
}

(async () => {
  const file = process.argv[2];
  if (!file) { console.error('használat: node bin/probe.js <seed-fájl|kandidát-json> [limit]'); process.exit(2); }
  const cfg = loadConfig();
  let targets = loadTargets(file, Number(process.argv[3] || cfg.limit || 0));
  const sink = makeSink(cfg);

  console.log(`Prober — ${targets.length} cél · tier ${cfg.tier} · sink ${cfg.sink}${cfg.sink === 'sqlite' ? ` (${cfg.dbPath})` : ''}`);
  console.log(`UA: ${cfg.userAgent} · párhuzamos: ${cfg.concurrency} · grace ${cfg.graceMs}ms${cfg.graceExtraAlways ? ` + mindig ${cfg.graceExtraMs}ms` : ` + ${cfg.graceExtraMs}ms a jelöltekre`}`);

  // A böngésző maga oldja fel a neveket, de a robots.txt-ellenőrzés Node-ból megy —
  // az pedig a hibás getaddrinfo-úton menne (lásd src/httpx.js). Ezért itt is
  // DNS-előpassz, és a lookup átadása.
  if (!cfg.skipDns) {
    const dns = await resolveHosts(targets.map((t) => t.host), cfg);
    cfg.lookup = makeLookup(dns.map, cfg);
    const deadSet = new Set(dns.dead);
    if (deadSet.size) console.log(`DNS: ${dns.alive.length} élő, ${deadSet.size} halott (a halottakat nem nyitjuk meg)`);
    targets = targets.filter((t) => !deadSet.has(t.host));
  }
  console.log('');

  const t0 = Date.now();
  let hits = 0, errs = 0, blocked = 0;
  const { runId, summary } = await runProbe({
    targets, cfg, sink,
    onResult: (r, p) => {
      if (r.status === 'live') {
        hits++;
        console.log(`  ★ TALÁLAT ${r.host} — ${r.tools.length} tool [${r.surface}] lang=${r.lang || '?'} :: ${r.tools.slice(0, 6).map((t) => t.name).join(', ')}`);
      }
      if (r.status === 'error') errs++;
      if (r.status === 'blocked') blocked++;
      if (p.done % 100 === 0 || p.done === p.total) {
        const rate = p.done / ((Date.now() - t0) / 1000);
        console.log(`  ${p.done}/${p.total} · ${hits} találat · ${errs} hiba · ${blocked} robots-tiltás · ${rate.toFixed(2)} domain/s · hátra ${Math.round((p.total - p.done) / rate / 60)} perc`);
      }
    },
  });

  console.log(`\nfutás: ${runId}`);
  if (summary) console.log(`összegzés: ${JSON.stringify(summary)}`);
  console.log(`${targets.length} domain, ${hits} találat, ${errs} hiba, ${blocked} tiltás — ${((Date.now() - t0) / 60000).toFixed(1)} perc`);
  sink.close();
})().catch((err) => { console.error('végzetes hiba:', err); process.exit(2); });
