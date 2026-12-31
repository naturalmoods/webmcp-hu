// Minden konfiguráció környezeti változóból:
// a homelab → Hetzner átállás így egy `docker run` legyen, ne migráció.
'use strict';

const num = (v, d) => (v === undefined || v === '' ? d : Number(v));
const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(v));

function loadConfig(env = process.env) {
  const cfg = {
    // --- azonosítás (K4: azonosítható crawler, magyar cég neve alatt fut) ---
    userAgent: env.USER_AGENT || 'WebMCPHU-Bot/0.2 (+https://webmcp.hu/meres)',

    // --- udvariasság ---
    // A "1 rps" a tervben per-host udvariasságot jelent, nem globális átvitel-korlátot:
    // egy domainre EGY navigáció jut futásonként, egyszerre max 1 kérés hostonként.
    // A globális átvitelt a párhuzamos hostok száma (concurrency) szabja meg.
    // (Globális 1 rps mellett a Tier A nem 3,3 óra, hanem 30+ lenne — lásd a séma-fix
    // indoklását: egy lapbetöltés 30-80 alkérés.)
    concurrency: num(env.CONCURRENCY, 2),
    // Per-worker minimum szünet két domain között. Egy hostra egyetlen navigáció
    // jut, tehát ez a globális átvitel padlója: max `concurrency` domain/s.

    perHostDelayMs: num(env.PER_HOST_DELAY_MS, 1000),
    respectRobots: bool(env.RESPECT_ROBOTS, true),
    // Kép/font/média blokkolása: kevesebb kérés a mért oldalnak és kevesebb sáv.
    // ALAPBÓL KI: az F0 mérés enélkül készült, és a G3 újramérésnél nem akarunk
    // két változót egyszerre mozgatni. Külön mérjük le, aztán dönthetünk.
    blockAssets: bool(env.BLOCK_ASSETS, false),

    // --- időzítés (F0 4. tanulsága: 3,5s alap + feltételes 5s ráadás) ---
    navTimeoutMs: num(env.NAV_TIMEOUT_MS, 30000),
    networkIdleMs: num(env.NETWORK_IDLE_MS, 10000),
    graceMs: num(env.GRACE_MS, 3500),
    graceExtraMs: num(env.GRACE_EXTRA_MS, 5000),
    // A ráadás-grace csak az előszűrő által jelölt (expectTools) domaineknek jár;
    // ezzel mindenkinek. Lásd az indoklást a probe.js-ben.
    graceExtraAlways: bool(env.GRACE_EXTRA_ALWAYS, false),
    robotsTimeoutMs: num(env.ROBOTS_TIMEOUT_MS, 8000),

    // --- DNS (lásd src/dns.js: a helyi resolver 30 szál fölött hamis NXDOMAIN-t ad) ---
    dnsConcurrency: num(env.DNS_CONCURRENCY, 40),
    dnsTimeoutMs: num(env.DNS_TIMEOUT_MS, 3000),
    dnsServers: env.DNS_SERVERS ? env.DNS_SERVERS.split(',').map((s) => s.trim()).filter(Boolean) : null,
    skipDns: bool(env.SKIP_DNS, false),
    // A rendszer-resolver mérve hazudik erre a terhelésre (lásd src/dns.js).
    systemDns: bool(env.SYSTEM_DNS, false),
    skipDnsVerify: bool(env.SKIP_DNS_VERIFY, false),

    // --- statikus előszűrő ---
    prefilterTimeoutMs: num(env.PREFILTER_TIMEOUT_MS, 12000),
    prefilterConcurrency: num(env.PREFILTER_CONCURRENCY, 8),

    // --- kimenet ---
    sink: env.SINK || 'sqlite', // 'sqlite' | 'jsonl'
    dbPath: env.DB_PATH || new URL('../../data/webmcp.sqlite', `file://${__filename}`).pathname,
    jsonlPath: env.JSONL_PATH || null,
    batchSize: num(env.BATCH_SIZE, 200),

    // --- futás ---
    tier: env.TIER || 'A',
    runId: env.RUN_ID || null, // ha nincs, a runner generál
    seedUrl: env.SEED_URL || null,
    seedFile: env.SEED_FILE || null,
    limit: num(env.LIMIT, 0), // 0 = nincs limit
  };

  return cfg;
}

module.exports = { loadConfig };
