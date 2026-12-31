// A statikus snapshot előállítása. Tiszta függvény: adatbázis-sorok → snapshot
// objektum. Ugyanez a formázás fut majd a Worker éjszakai cronjában (D1 → R2),
// ezért a FORMÁTUM a szerződés, és verziózva van (`version`). A leírás:
// snapshot/README.md — az exportáló és a fogyasztó (Astro-build) is ahhoz igazodik.
'use strict';

const VERSION = 1;

// Egy oldal jellege: FELISMERT-e a toolokat közzétevő platform-adapter. Ez a
// K8-as kockázat kezelése az adatban: a 86 magyar találatból 83 azonos, 10 toolos
// Shopify-készlet, és a regiszternek meg kell tudnia mutatni, mi jött
// platform-szinten.
//
// FIGYELEM: a `custom` NEM azt jelenti, hogy az oldal saját implementációt írt —
// csak azt, hogy egyetlen ismert adapter-markerünk sem illeszkedett. Lehet olyan
// adapter is, amit nem ismerünk. A fogyasztó ezért nem „saját implementáció"
// néven jeleníti meg. Lásd snapshot/README.md.
const ADAPTER_MARKERS = ['shopify-adapter'];

function classifyKind(site, scan) {
  if (site.status !== 'live') return null;
  const signals = (scan && scan.signals ? scan.signals.split(',') : []);
  if (signals.some((s) => ADAPTER_MARKERS.includes(s))) return 'platform-adapter';
  return 'custom';
}

const parseJson = (s) => { if (!s) return null; try { return JSON.parse(s); } catch { return null; } };
const list = (s) => (s ? s.split(',').filter(Boolean) : []);

function build({ sites, tools, scans, runs, generatedAt = new Date().toISOString() }) {
  const scanByHost = new Map(scans.map((s) => [s.host, s]));
  const toolsByHost = new Map();
  for (const t of tools) {
    if (!toolsByHost.has(t.host)) toolsByHost.set(t.host, []);
    toolsByHost.get(t.host).push(t);
  }

  const outSites = sites
    .filter((s) => s.status === 'live' || s.status === 'gone' || s.status === 'submitted')
    .map((s) => {
      const scan = scanByHost.get(s.host);
      const own = toolsByHost.get(s.host) || [];
      return {
        host: s.host,
        url: s.url,
        title: s.title,
        description: s.description,
        status: s.status,
        kind: classifyKind(s, scan),
        platform: scan ? list(scan.platforms) : [],
        lang: scan ? scan.lang : null,
        surface: s.surface,
        api: s.api,
        toolCount: own.filter((t) => !t.removed_at).length,
        firstHitAt: s.first_hit_at,
        lastHitAt: s.last_hit_at,
        lastProbeAt: s.last_probe_at,
        source: s.source,
        tools: own.map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          inputSchema: parseJson(t.input_schema),
          annotations: parseJson(t.annotations),
          pagePath: t.page_path,
          firstSeenAt: t.first_seen_at,
          lastSeenAt: t.last_seen_at,
          removedAt: t.removed_at,
        })),
      };
    });

  // --- statisztika ---
  const count = (arr, key) => {
    const m = new Map();
    for (const x of arr) { const k = key(x); m.set(k, (m.get(k) || 0) + 1); }
    return m;
  };

  const platformAgg = new Map();
  for (const sc of scans) {
    const names = list(sc.platforms);
    for (const p of (names.length ? names : ['(nem azonosított)'])) {
      if (!platformAgg.has(p)) platformAgg.set(p, { platform: p, domains: 0, strong: 0, adapter: 0, mention: 0 });
      const a = platformAgg.get(p);
      a.domains++;
      if (sc.strength === 'strong') a.strong++;
      if (sc.strength === 'weak') a.mention++;
      if (list(sc.signals).some((x) => ADAPTER_MARKERS.includes(x))) a.adapter++;
    }
  }

  const liveTools = tools.filter((t) => !t.removed_at);
  const surfaceAgg = new Map();
  for (const s of outSites) {
    if (s.status !== 'live' || !s.surface) continue;
    if (!surfaceAgg.has(s.surface)) surfaceAgg.set(s.surface, { surface: s.surface, hosts: 0, tools: 0 });
    const a = surfaceAgg.get(s.surface);
    a.hosts++; a.tools += s.toolCount;
  }

  const scanStatus = count(scans, (s) => s.status);
  const blockedReasons = count(scans.filter((s) => s.status === 'blocked'), (s) => String(s.error || '').replace(/:.*/, ''));

  const stats = {
    sites: Object.fromEntries(count(sites, (s) => s.status)),
    live: outSites.filter((s) => s.status === 'live').length,
    kinds: Object.fromEntries(count(outSites.filter((s) => s.kind), (s) => s.kind)),
    tools: { live: liveTools.length, removed: tools.length - liveTools.length },
    surfaces: [...surfaceAgg.values()].sort((a, b) => b.hosts - a.hosts),
    platforms: [...platformAgg.values()].sort((a, b) => b.domains - a.domains),
    topTools: [...count(liveTools, (t) => t.name).entries()]
      .map(([name, n]) => ({ name, sites: n }))
      .sort((a, b) => b.sites - a.sites)
      .slice(0, 25),
    coverage: {
      domainsRecorded: scans.length,
      measured: scans.length - (scanStatus.get('dns-halott') || 0),
      clean: scanStatus.get('clean') || 0,
      dnsDead: scanStatus.get('dns-halott') || 0,
      hostDead: scanStatus.get('dead') || 0,
      error: scanStatus.get('error') || 0,
      blocked: scanStatus.get('blocked') || 0,
      // Fontos a becsületes olvasáshoz: a "blocked" nagy része NEM tiltás, hanem
      // a robots.txt elérési hibája, amit konzervatívan tiltásként kezelünk.
      blockedReasons: Object.fromEntries(blockedReasons),
      trueDisallow: blockedReasons.get('robots-disallow') || 0,
      // A 400 KB-os olvasási plafont elérő, jel nélküli domainek BIZONYTALANOK.
      truncatedUncertain: scans.filter((s) => s.truncated && s.strength == null).length,
    },
    runs: runs.map((r) => ({
      runId: r.run_id, tier: r.tier, status: r.status,
      startedAt: r.started_at, finishedAt: r.finished_at,
      domainsSeeded: r.domains_seeded, domainsProbed: r.domains_probed,
      hits: r.hits, errors: r.errors, robotsBlocked: r.robots_blocked,
    })),
  };

  return {
    version: VERSION,
    generatedAt,
    attribution: {
      producedBy: 'webmcp.hu — Cre-Art Stúdió Bt.',
      seedSources: ['Tranco top-1M', 'DomCop Open PageRank top-10M'],
      globalCatalog: 'webmcp.com /api/v1/sites',
      note: 'A mérés soha nem futtat eszközt, csak felderít. robots.txt-tisztelet, azonosítható User-Agent.',
    },
    stats,
    sites: outSites,
  };
}

module.exports = { build, VERSION, classifyKind };
