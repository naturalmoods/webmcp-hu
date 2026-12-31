#!/usr/bin/env node
// G4 — Funnel B: a fordított irány. Nem .hu domaineket keresünk, hanem a világ
// WebMCP-oldalait, és azokat szűrjük magyarra. Napi néhány
// kérés, nulla crawl — ez adja a legkorábbi magyar jelet, és ez a projekt
// legérzékenyebb korai indikátora.
//
// A kimenet KANDIDÁTLISTA, nem tény: a talált hostokat a prober méri meg.
// Idempotens — ismételt futás nem duplikál, csak a `last_seen`-t frissíti.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { scoreHungarian } = require('../src/hungarian');

const ROOT = path.join(__dirname, '..');
const SEED_FILE = path.join(ROOT, '..', 'seeds', 'funnel-b-candidates.json');
// Külön lista: magyar MCP-ökoszisztéma. NEM regiszter-kandidát (nem böngészőben
// publikál WebMCP toolt), de a legértékesebb megkeresési célcsoport — ők azok,
// akik holnap WebMCP-t is írnak, ha tudnak róla. Mérve 2026-09-07: a `registerTool`
// szó a szerver-oldali MCP szótárában is benne van, ezért a naiv szűrő ide
// sorolta a `magyar-jogszabaly-mcp`-t és az `mcp-brunella-core`-t.
const ECOSYSTEM_FILE = path.join(ROOT, '..', 'seeds', 'funnel-b-mcp-okoszisztema.json');
const UA = process.env.USER_AGENT || 'WebMCPHU-FunnelB/0.1 (+https://webmcp.hu/meres)';
const SLEEP_MS = Number(process.env.GH_SLEEP_MS || 6500); // code search: 10 kérés/perc
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function githubToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

// --- 1. webmcp.com katalógus -------------------------------------------------
async function collectWebmcp() {
  const sites = [];
  let offset = 0, total = null;
  while (total === null || offset < total) {
    const res = await fetch(`https://webmcp.com/api/v1/sites?limit=100&offset=${offset}`, {
      headers: { 'user-agent': UA },
    });
    if (!res.ok) throw new Error(`webmcp.com ${res.status}`);
    const j = await res.json();
    total = j.total;
    if (!j.sites || !j.sites.length) break;
    sites.push(...j.sites);
    offset += 100;
  }

  const candidates = [];
  for (const s of sites) {
    let host;
    try { host = new URL(s.url || `https://${s.host}`).hostname; } catch { continue; }
    const text = [s.name, s.desc, s.category, ...(s.tools || []).map((t) => t.name || t)].filter(Boolean).join(' ');
    const v = scoreHungarian(text, { host });
    if (v.hungarian) {
      candidates.push({ host, url: s.url || `https://${host}`, source: 'webmcp.com', why: v.reasons.join('+'), score: v.score, expectTools: true });
    }
  }
  return { total: sites.length, candidates };
}

// --- 2. GitHub code search ---------------------------------------------------
// A globális darabszám trendje önmagában is jel; a magyar-szűrt lekérdezések
// pedig a konkrét kandidátokat adják.
// FIGYELEM a trend-számokra: a 0.5-ös terv 3 064-et mért `"document.modelContext"
// OR "navigator.modelContext"`-re. A REST code search NEM támogatja az OR-t (literális
// termként kezeli), ezért az a szám nem összemérhető az itteni, kifejezésenkénti
// darabszámokkal, és a REST `total_count` maga is közelítés. Ezek a lekérdezések a
// MÓDSZERT fixálják — a trend innentől ezekhez képest értelmezendő, nem a 3 064-hez.
const TREND_QUERIES = ['"document.modelContext"', '"navigator.modelContext"', '"navigator.modelContextTesting"'];

// WebMCP-specifikus magyar lekérdezések: a felület nevét MINDIG tartalmazzák.
const HU_QUERIES = [
  '"modelContext" "Kapcsolat"',
  '"modelContext" "Kosárba"',
  '"modelContext" "Bejelentkezés"',
  '"modelContext" "Adatkezelési"',
  '"modelContext" "Kezdőlap"',
  '"modelContext" "Impresszum"',
  '"modelContext" "Szolgáltatások"',
  '"modelContext" "magyar"',
];

// Ökoszisztéma-lekérdezések: általános MCP, magyar jellel. Ezek NEM regiszter-
// kandidátok, hanem megkeresési célok.
const ECO_QUERIES = ['"registerTool" "magyar"', '"@modelcontextprotocol/sdk" "magyar"'];

// Egy repóról eldönti, van-e benne VALÓDI WebMCP-felület. Ez a szűrő választja el
// a böngészős WebMCP-t a szerver-oldali MCP-től.
async function verifyWebmcp(token, repo) {
  for (const needle of ['"document.modelContext"', '"navigator.modelContext"', '"navigator.modelContextTesting"']) {
    const r = await ghSearch(token, `repo:${repo} ${needle}`);
    await sleep(SLEEP_MS);
    if (!r.error && r.total > 0) return { webmcp: true, evidence: `${needle}:${r.total}` };
  }
  return { webmcp: false, evidence: 'nincs WebMCP-felület a repóban' };
}

async function ghSearch(token, q, kind = 'code') {
  const res = await fetch(`https://api.github.com/search/${kind}?q=${encodeURIComponent(q)}&per_page=50`, {
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'user-agent': UA,
      'x-github-api-version': '2022-11-28',
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return { error: `${res.status} ${body.message || ''}`.trim(), total: null, items: [] };
  return { total: body.total_count, items: body.items || [] };
}

async function collectGithub(token) {
  const trend = {};
  const hits = new Map(); // repo full_name → {paths, queries}
  const errors = [];

  for (const q of TREND_QUERIES) {
    const r = await ghSearch(token, q);
    trend[q] = r.error ? `HIBA: ${r.error}` : r.total;
    if (r.error) errors.push(`${q}: ${r.error}`);
    await sleep(SLEEP_MS);
  }

  for (const q of HU_QUERIES) {
    const r = await ghSearch(token, q);
    if (r.error) { errors.push(`${q}: ${r.error}`); await sleep(SLEEP_MS); continue; }
    for (const it of r.items) {
      const key = it.repository.full_name;
      if (!hits.has(key)) hits.set(key, { repo: it.repository, paths: [], queries: [] });
      hits.get(key).paths.push(it.path);
      hits.get(key).queries.push(q);
    }
    console.log(`  gh: ${q} → ${r.total} találat${r.items.length ? ` (${r.items.length} vizsgálva)` : ''}`);
    await sleep(SLEEP_MS);
  }

  // Ökoszisztéma-lekérdezések (külön listára)
  const ecoHits = new Map();
  for (const q of ECO_QUERIES) {
    const r = await ghSearch(token, q);
    if (r.error) { errors.push(`${q}: ${r.error}`); await sleep(SLEEP_MS); continue; }
    for (const it of r.items) {
      if (!ecoHits.has(it.repository.full_name)) ecoHits.set(it.repository.full_name, it.repository);
    }
    console.log(`  gh (ökoszisztéma): ${q} → ${r.total} találat`);
    await sleep(SLEEP_MS);
  }

  // A találatok repóit értékeljük: homepage .hu? magyar leírás?
  const candidates = [];
  const ecosystem = [];
  for (const [full, h] of hits) {
    const text = [h.repo.description, h.repo.name, full].filter(Boolean).join(' ');
    const homepage = h.repo.homepage || null;
    let host = null;
    if (homepage) { try { host = new URL(homepage.startsWith('http') ? homepage : `https://${homepage}`).hostname; } catch {} }
    const v = scoreHungarian(text, { host: host || '' });
    if (!(v.hungarian || (host && /\.hu$/i.test(host)))) continue;

    // Ellenőrzés: valóban WebMCP, vagy csak szerver-oldali MCP magyar szöveggel?
    const ver = await verifyWebmcp(token, full);
    const entry = {
      host: host || `github:${full}`,
      url: homepage || h.repo.html_url,
      source: 'github',
      why: `${v.reasons.join('+') || 'repo'}|${[...new Set(h.queries)].length}q|${h.paths[0]}`,
      evidence: ver.evidence,
      score: v.score,
      repo: full,
      desc: h.repo.description || null,
      expectTools: true,
    };
    if (ver.webmcp && host) candidates.push(entry);
    else ecosystem.push({ ...entry, expectTools: false, kind: ver.webmcp ? 'webmcp-repo-honlap-nélkül' : 'szerver-oldali-mcp' });
  }

  // Az ökoszisztéma-lekérdezések magyar találatai is ide jönnek.
  for (const [full, repo] of ecoHits) {
    if (ecosystem.some((e) => e.repo === full) || candidates.some((c) => c.repo === full)) continue;
    let host = null;
    if (repo.homepage) { try { host = new URL(repo.homepage.startsWith('http') ? repo.homepage : `https://${repo.homepage}`).hostname; } catch {} }
    const v = scoreHungarian([repo.description, repo.name, full].filter(Boolean).join(' '), { host: host || '' });
    if (!v.hungarian) continue;
    ecosystem.push({ host: host || `github:${full}`, url: repo.homepage || repo.html_url, source: 'github-eco',
      why: v.reasons.join('+'), evidence: 'ökoszisztéma-lekérdezés', score: v.score, repo: full,
      desc: repo.description || null, expectTools: false, kind: 'szerver-oldali-mcp' });
  }

  return { trend, reposSeen: hits.size, candidates, ecosystem, errors };
}

// --- futtatás ----------------------------------------------------------------
(async () => {
  const runAt = new Date().toISOString();
  console.log(`Funnel B — ${runAt}\n`);

  const report = { runAt, webmcp: null, github: null };

  console.log('1. webmcp.com /api/v1/sites');
  try {
    const w = await collectWebmcp();
    report.webmcp = { total: w.total, candidates: w.candidates.length };
    console.log(`   ${w.total} oldal a katalógusban → ${w.candidates.length} magyar kandidát`);
    if (w.candidates.length) for (const c of w.candidates) console.log(`   + ${c.host} (${c.why})`);
    report.webmcpCandidates = w.candidates;
  } catch (err) {
    report.webmcp = { error: String(err.message) };
    console.log(`   HIBA: ${err.message}`);
  }

  console.log('\n2. GitHub code search');
  const token = githubToken();
  if (!token) {
    console.log('   KIHAGYVA: nincs GITHUB_TOKEN és a `gh auth token` sem ad tokent');
    report.github = { skipped: 'no-token' };
  } else {
    const g = await collectGithub(token);
    report.github = { trend: g.trend, reposSeen: g.reposSeen, candidates: g.candidates.length, ecosystem: g.ecosystem.length, errors: g.errors };
    report.githubCandidates = g.candidates;
    report.ecosystem = g.ecosystem;
    console.log(`\n   globális trend:`);
    for (const [q, n] of Object.entries(g.trend)) console.log(`     ${q} → ${n}`);
    console.log(`   ${g.reposSeen} repo a magyar-szűrt lekérdezésekből → ${g.candidates.length} WebMCP-kandidát, ${g.ecosystem.length} ökoszisztéma-jel`);
    if (g.candidates.length) for (const c of g.candidates) console.log(`   + KANDIDÁT ${c.host} — ${c.evidence}`);
    if (g.ecosystem.length) for (const c of g.ecosystem) console.log(`   · ökoszisztéma: ${c.repo} (${c.kind}) — ${String(c.desc || '').slice(0, 62)}`);
    if (g.errors.length) console.log(`   figyelmeztetések: ${g.errors.join(' | ')}`);
  }

  // --- kandidátlista összefésülése (idempotens) ---
  const found = [...(report.webmcpCandidates || []), ...(report.githubCandidates || [])];
  let existing = [];
  try { existing = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8')); } catch {}
  const byHost = new Map(existing.map((c) => [c.host, c]));
  const fresh = [];
  for (const c of found) {
    if (byHost.has(c.host)) {
      const prev = byHost.get(c.host);
      prev.last_seen = runAt;
      prev.why = c.why;
      prev.score = c.score;
    } else {
      byHost.set(c.host, { ...c, first_seen: runAt, last_seen: runAt });
      fresh.push(c.host);
    }
  }
  const merged = [...byHost.values()].sort((a, b) => b.score - a.score);
  fs.mkdirSync(path.dirname(SEED_FILE), { recursive: true });
  fs.writeFileSync(SEED_FILE, JSON.stringify(merged, null, 1));

  // ökoszisztéma-lista, ugyanúgy idempotensen
  let eco = [];
  try { eco = JSON.parse(fs.readFileSync(ECOSYSTEM_FILE, 'utf8')); } catch {}
  const ecoByRepo = new Map(eco.map((e) => [e.repo || e.host, e]));
  let ecoNew = 0;
  for (const e of report.ecosystem || []) {
    const k = e.repo || e.host;
    if (ecoByRepo.has(k)) { ecoByRepo.get(k).last_seen = runAt; }
    else { ecoByRepo.set(k, { ...e, first_seen: runAt, last_seen: runAt }); ecoNew++; }
  }
  fs.writeFileSync(ECOSYSTEM_FILE, JSON.stringify([...ecoByRepo.values()], null, 1));

  const logFile = path.join(ROOT, 'out', `funnel-b-${runAt.slice(0, 10)}.json`);
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  fs.writeFileSync(logFile, JSON.stringify(report, null, 1));

  console.log('\n--- ÖSSZEGZÉS ---');
  console.log(`kandidátlista: ${merged.length} host (${fresh.length} új${fresh.length ? ': ' + fresh.join(', ') : ''})`);
  console.log(`  → ${path.relative(process.cwd(), SEED_FILE)}`);
  console.log(`ökoszisztéma-lista: ${ecoByRepo.size} repo (${ecoNew} új) → ${path.relative(process.cwd(), ECOSYSTEM_FILE)}`);
  console.log(`futásnapló → ${path.relative(process.cwd(), logFile)}`);
  if (!merged.length) {
    console.log('\nÜRES, és ez a helyes kiindulási állapot: a webmcp.com katalógusában 0 `.hu`');
    console.log('domain van, a GitHubon pedig a magyar-szűrt lekérdezések sem adnak találatot.');
    console.log('A terv 4.1 pontja ezt előre jelezte — ez a legérzékenyebb korai jelződ, tehát');
    console.log('a napi futtatás értéke nem a mai eredmény, hanem az, hogy észreveszed a váltást.');
  }
})().catch((err) => { console.error('végzetes hiba:', err); process.exit(2); });
