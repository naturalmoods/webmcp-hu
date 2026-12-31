// DNS-előpassz. Két dolgot ad: (1) kiszűri a halott domaineket, mielőtt HTTP-t
// próbálnánk rájuk, (2) megszünteti a HTTP-szálakat blokkoló DNS-timeoutokat.
//
// MÉRT CSAPDA (2026-09-07) — ez az egész modul indoka.
//
// A helyi (rendszer-) resolver erre a terhelésre HASZNÁLHATATLAN: nem hibázik és
// nem lassul, hanem csendben hamis NXDOMAIN-t ad. Ugyanazon 1000 valós `.hu`
// domainen, 25 párhuzamos kéréssel:
//
//   resolver              átvitel   élő   halott
//   rendszer                 12/s   394   606 (61%)   ← az élők 48%-a hamis halott
//   Google 8.8.8.8          119/s   875   125 (13%)
//   Cloudflare 1.1.1.1      207/s   876   124 (12%)
//
// A két publikus resolver egyetért (875 vs 876), tehát ők a referencia. Egy korábbi
// mérés alapján azt hittük, hogy a rendszer-resolver ~30 szál alatt biztonságos —
// ez TÉVES volt, 25 szálon is hazudik. Ezért:
//
//   * az alap a publikus resolver (Cloudflare, majd Google),
//   * MINDEN halottnak minősített hostot egy MÁSODIK resolver is megerősít, mielőtt
//     annak írnánk (a hostok ~12%-a, elhanyagolható költség, és épp azt a hibát
//     fogja meg, amit itt találtunk),
//   * a rendszer-resolver csak explicit `SYSTEM_DNS=1`-gyel használható.
//
// Adatvédelmi megjegyzés: a feloldott nevek nyilvános domainlistából jönnek
// (Tranco/DomCop), és a crawl maga is ugyanezeket a hostokat keresi fel, tehát a
// publikus resolver használata itt nem tár fel új információt harmadik félnek.
'use strict';

const { Resolver } = require('dns').promises;

const SAFE_CONCURRENCY = 40;                       // publikus resolverrel mérve stabil
const DEFAULT_SERVERS = ['1.1.1.1', '1.0.0.1'];    // elsődleges (mérve a leggyorsabb)
const VERIFY_SERVERS = ['8.8.8.8', '8.8.4.4'];     // a "halott" verdikt megerősítője

function makeResolver({ servers = null, timeoutMs = 3000, tries = 2 } = {}) {
  const r = new Resolver({ timeout: timeoutMs, tries });
  if (servers && servers.length) r.setServers(servers);
  return r;
}

// Egy host: A-rekord, és AAAA CSAK akkor, ha a név létezik, de nincs A-rekordja.
//
// A hibakód-alapú döntés kritikus a sebességhez, és ezt is élesben mértük meg:
// a "minden resolve4-hiba után próbáljunk resolve6-ot" változat 3 újrapróbával és
// 5s timeouttal egy halott domainre akár 30 másodpercig fogva tartott egy szálat,
// és a teljes DNS-passzt 4 perc alatt sem vitte 2000 hostig. A benchmarkjaim
// viszont csak resolve4-et mértek, ezért adtak 79-332 host/s-t — a v6-fallback
// költsége nem volt bennük.
//
//   NXDOMAIN / ENOTFOUND → a név egyáltalán nem létezik → AAAA-t sem érdemes kérni
//   ENODATA / NODATA     → a név létezik, de nincs A-rekordja → AAAA-t kérünk
//
// `.hu` alatt a csak-IPv6 oldal elhanyagolható, de a szemantika így korrekt.
const NAME_MISSING = /ENOTFOUND|NXDOMAIN|EBADNAME/;

async function resolveOne(resolver, host) {
  try {
    return { alive: true, addrs: await resolver.resolve4(host) };
  } catch (err4) {
    const code = (err4 && err4.code) || 'ENOTFOUND';
    if (NAME_MISSING.test(code)) return { alive: false, code };
    try {
      return { alive: true, addrs: await resolver.resolve6(host), v6only: true };
    } catch (err6) {
      return { alive: false, code: `${code}/${(err6 && err6.code) || '?'}` };
    }
  }
}

async function resolveHosts(hosts, cfg = {}, onProgress = null) {
  const conc = Math.min(cfg.dnsConcurrency || SAFE_CONCURRENCY, SAFE_CONCURRENCY);
  const servers = cfg.systemDns ? null : (cfg.dnsServers && cfg.dnsServers.length ? cfg.dnsServers : DEFAULT_SERVERS);
  const resolver = makeResolver({ servers, timeoutMs: cfg.dnsTimeoutMs });
  const out = new Map();
  const queue = [...hosts];
  const t0 = Date.now();
  let done = 0;

  const drain = async (r, list, sink) => {
    const q = [...list];
    await Promise.all(Array.from({ length: conc }, async () => {
      while (q.length) {
        const host = q.shift();
        sink.set(host, await resolveOne(r, host));
        done++;
        if (onProgress && done % 1000 === 0) {
          onProgress({ done, total: hosts.length, rate: done / ((Date.now() - t0) / 1000) });
        }
      }
    }));
  };

  await drain(resolver, queue, out);

  // Második vélemény minden "halott" verdiktre. Ez fogja meg a resolver-hazugságot.
  const suspects = [...out.entries()].filter(([, v]) => !v.alive).map(([h]) => h);
  let rescued = 0;
  if (suspects.length && !cfg.skipDnsVerify) {
    const verifier = makeResolver({ servers: cfg.systemDns ? VERIFY_SERVERS : VERIFY_SERVERS, timeoutMs: cfg.dnsTimeoutMs });
    const second = new Map();
    done -= suspects.length; // a megerősítés ne duplázza a haladásjelzőt
    await drain(verifier, suspects, second);
    for (const [host, v] of second) {
      if (v.alive) { out.set(host, { ...v, rescuedBy: 'második resolver' }); rescued++; }
    }
  }

  const alive = [...out.entries()].filter(([, v]) => v.alive).map(([h]) => h);
  const dead = [...out.entries()].filter(([, v]) => !v.alive).map(([h]) => h);
  return { map: out, alive, dead, rescued, wallMs: Date.now() - t0, concurrency: conc, servers: servers || 'rendszer' };
}

// A HTTP-réteg `lookup` függvénye: az előpassz által feloldott IP-t adja vissza,
// ismeretlen hostra (pl. átirányítás máshová) c-ares-szel oldja fel és gyorsítótáraz.
// Így a `getaddrinfo` — és vele a rendszer-resolver hazugságai — teljesen kimarad.
function makeLookup(map = new Map(), cfg = {}) {
  const resolver = makeResolver({
    servers: cfg.systemDns ? null : (cfg.dnsServers && cfg.dnsServers.length ? cfg.dnsServers : DEFAULT_SERVERS),
    timeoutMs: cfg.dnsTimeoutMs,
  });
  const cache = new Map();

  return function lookup(hostname, options, callback) {
    if (typeof options === 'function') { callback = options; options = {}; }
    const all = options && options.all;
    const hit = map.get(hostname) || cache.get(hostname);
    if (hit && hit.alive && hit.addrs && hit.addrs.length) {
      const family = hit.v6only ? 6 : 4;
      return process.nextTick(() =>
        all ? callback(null, hit.addrs.map((address) => ({ address, family })))
            : callback(null, hit.addrs[0], family));
    }
    if (hit && !hit.alive) {
      const err = new Error(`getaddrinfo ENOTFOUND ${hostname}`);
      err.code = 'ENOTFOUND';
      return process.nextTick(() => callback(err));
    }
    resolveOne(resolver, hostname).then((r) => {
      cache.set(hostname, r);
      if (!r.alive) {
        const err = new Error(`getaddrinfo ENOTFOUND ${hostname}`);
        err.code = 'ENOTFOUND';
        return callback(err);
      }
      const family = r.v6only ? 6 : 4;
      return all ? callback(null, r.addrs.map((address) => ({ address, family })))
                 : callback(null, r.addrs[0], family);
    }).catch((err) => callback(err));
  };
}

module.exports = { resolveHosts, resolveOne, makeResolver, makeLookup, SAFE_CONCURRENCY, DEFAULT_SERVERS };
