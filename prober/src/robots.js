// robots.txt — RFC 9309 szerinti minimál-implementáció, dependency nélkül.
// K4 (reputációs kockázat): ez egy magyar cég neve alatt futó, azonosítható
// crawler, a robots-tisztelet nem opcionális.
//
// Rögzített döntések (a tervből hiányoztak, különben találgatás lenne):
//   * UA-token egyeztetés: 'webmcphu-bot' vagy a régi 'webmcphu-prober' (aki azt
//     tiltotta le, annak a tiltása marad), ha nincs ilyen csoport, akkor '*'.
//   * A homepage-probe a '/' útvonalat kéri, tehát `Disallow: /` TILT minket.
//   * 4xx (nincs robots.txt) → szabad.
//   * 5xx/429 vagy időtúllépés a robots.txt-n → ebben a futásban kihagyjuk a domaint
//     (RFC 9309: az elérhetetlen robots teljes tiltásként kezelendő), de a
//     `robots_blocked` számlálóban látszik, nem tűnik el csendben.
//   * DNS-hiba / kapcsolat-elutasítás → NEM robots-tiltás, hanem HALOTT HOST.
//     Mérve 200 valódi `.hu` domainen (2026-09-07): 19 domain esett ki
//     robots-hibára, és ezek nagy része nem tiltás, hanem nem létező oldal.
//     Ha mindet "blokkoltnak" számoljuk, a statisztika azt sugallja, hogy a
//     magyar web 9,5%-a kizárt minket — pedig csak halott domainek.
//   * Crawl-delay: figyelembe vesszük, ha nagyobb a beállított per-host késleltetésnél.
'use strict';

const { get } = require('./httpx');
const { publicUrl } = require('./network');

// A robots.txt-token RFC 9309 szerint csak betű, '-' és '_' lehet — pont nem.
const OUR_TOKENS = ['webmcphu-bot', 'webmcphu-prober'];

// Lineáris idejű RFC 9309 útvonal-illesztés (ReDoS-mentes: nincs RegExp-visszalépés).
function matchPath(pattern, path) {
  const anchored = pattern.endsWith('$');
  const raw = anchored ? pattern.slice(0, -1) : pattern;
  const parts = raw.split('*');
  if (!path.startsWith(parts[0])) return false;
  if (parts.length === 1) return !anchored || path.length === parts[0].length;
  let pos = parts[0].length;
  for (let i = 1; i < parts.length - 1; i++) {
    const seg = parts[i];
    if (!seg) continue;
    const idx = path.indexOf(seg, pos);
    if (idx === -1) return false;
    pos = idx + seg.length;
  }
  const last = parts[parts.length - 1];
  if (anchored) return last === '' ? true : path.length - pos >= last.length && path.endsWith(last);
  return last === '' ? true : path.indexOf(last, pos) !== -1;
}

function parseRobots(text, tokens = OUR_TOKENS) {
  const groups = [];
  let current = null;
  let expectingAgents = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (field === 'user-agent') {
      if (!expectingAgents || !current) {
        current = { agents: [], rules: [], crawlDelay: null };
        groups.push(current);
        expectingAgents = true;
      }
      current.agents.push(value.toLowerCase());
      continue;
    }
    if (!current) continue;
    expectingAgents = false;

    if (field === 'disallow' || field === 'allow') {
      // Üres Disallow = nincs tiltás (RFC 9309 2.2.2).
      if (field === 'disallow' && value === '') continue;
      if (value === '') continue;
      current.rules.push({ allow: field === 'allow', path: value, len: value.length });
    } else if (field === 'crawl-delay') {
      const d = Number(value.replace(',', '.'));
      if (Number.isFinite(d) && d >= 0) current.crawlDelay = d;
    }
  }

  // A legspecifikusabb egyező csoport nyer: saját token > '*'.
  const exact = groups.filter((g) => g.agents.some((a) => tokens.includes(a)));
  const wildcard = groups.filter((g) => g.agents.includes('*'));
  const picked = exact.length ? exact : wildcard;
  if (!picked.length) return { rules: [], crawlDelay: null, group: 'none' };

  return {
    rules: picked.flatMap((g) => g.rules),
    crawlDelay: picked.reduce((a, g) => (g.crawlDelay != null ? Math.max(a ?? 0, g.crawlDelay) : a), null),
    group: exact.length ? exact[0].agents.find((a) => tokens.includes(a)) : '*',
  };
}

function isAllowed(parsed, path) {
  let best = null;
  for (const rule of parsed.rules) {
    if (!matchPath(rule.path, path)) continue;
    // Leghosszabb egyezés nyer; döntetlennél az Allow (RFC 9309 2.2.2).
    if (!best || rule.len > best.len || (rule.len === best.len && rule.allow)) best = rule;
  }
  return best ? best.allow : true;
}

async function fetchRobots(origin, { userAgent, timeoutMs, lookup }) {
  const res = await get(new URL('/robots.txt', origin).href, {
    userAgent, timeoutMs, lookup, accept: 'text/plain,*/*', cap: 512 * 1024,
  });

  if (res.error === 'timeout') return { verdict: 'blocked', reason: 'robots-timeout' };
  if (res.error) {
    // A host maga nem létezik / nem fogad kapcsolatot → nem tiltás, halott domain.
    if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|bad-url|bad-protocol/.test(res.error)) {
      return { verdict: 'dead', reason: `host-halott:${res.error}` };
    }
    if (res.status >= 500 || res.status === 429) return { verdict: 'blocked', reason: `robots-${res.status}` };
    if (res.status >= 400) return { verdict: 'allow', reason: `robots-${res.status}-none` };
    return { verdict: 'blocked', reason: `robots-elérhetetlen:${res.error}` };
  }
  if (res.status >= 500 || res.status === 429) return { verdict: 'blocked', reason: `robots-${res.status}` };
  if (res.status >= 400) return { verdict: 'allow', reason: `robots-${res.status}-none` };
  return { verdict: 'parsed', text: res.text || '' };
}

// Egy domainre: szabad-e a '/' megnyitása, és mekkora késleltetést kér.
async function checkRobots(url, cfg) {
  let u;
  try { u = publicUrl(url); }
  catch (err) { return { allowed: false, reason: `network-blocked:${err.code || 'bad-url'}`, crawlDelayMs: 0 }; }
  if (!cfg.respectRobots) return { allowed: true, reason: 'robots-disabled', crawlDelayMs: 0 };

  const r = await fetchRobots(u.origin, { userAgent: cfg.userAgent, timeoutMs: cfg.robotsTimeoutMs, lookup: cfg.lookup });
  if (r.verdict === 'dead') return { allowed: false, dead: true, reason: r.reason, crawlDelayMs: 0 };
  if (r.verdict === 'blocked') return { allowed: false, reason: r.reason, crawlDelayMs: 0 };
  if (r.verdict === 'allow') return { allowed: true, reason: r.reason, crawlDelayMs: 0 };

  const parsed = parseRobots(r.text, cfg.robotsTokens);
  const allowed = isAllowed(parsed, u.pathname || '/');
  return {
    allowed,
    reason: allowed ? `robots-ok:${parsed.group}` : `robots-disallow:${parsed.group}`,
    crawlDelayMs: parsed.crawlDelay != null ? Math.round(parsed.crawlDelay * 1000) : 0,
  };
}

module.exports = { parseRobots, isAllowed, checkRobots, fetchRobots, OUR_TOKENS };
