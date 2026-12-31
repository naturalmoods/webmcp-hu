// Minimál HTTP-kliens a felderítéshez, `fetch` helyett — EGYETLEN okból: hogy a
// névfeloldást mi végezzük.
//
// A `fetch` (és minden Node-os HTTP) a `dns.lookup`-ot használja, ami a libuv
// threadpoolján futó `getaddrinfo`. Mérve 200 valós `.hu` hoston, 24 párhuzamos
// kéréssel:
//
//   threadpool=4 (alap)   0,9 lookup/s   3/200 hibás
//   threadpool=64         3,6 lookup/s  97/200 HIBÁS   ← a rendszer-resolver összeomlik
//
// Tehát a getaddrinfo-út vagy lassú (a teljes platform-passz 173 perc), vagy
// gyors és hamis. Ez a modul a `lookup` opciót használja, amit a http/https
// átad a socketnek: a DNS-előpassz (src/dns.js) által c-ares-szel, publikus
// resolverrel már feloldott IP-t adjuk vissza. A hostnév változatlan marad, így
// a TLS SNI és a Host fejléc is helyes.
//
// Amit a `fetch`-ből pótolni kell: átirányítás-követés, tömörítés-kibontás
// (a `fetch` ezt automatikusan teszi; nélküle vagy 4× a sáv, vagy bináris szemét),
// és a levágás/korai megszakítás.
'use strict';

const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { publicUrl, publicLookup } = require('./network');

const agents = {
  http: new http.Agent({ keepAlive: true, keepAliveMsecs: 5000, maxSockets: 128 }),
  https: new https.Agent({ keepAlive: true, keepAliveMsecs: 5000, maxSockets: 128, rejectUnauthorized: true }),
};

const REDIRECT = new Set([301, 302, 303, 307, 308]);

function decompressor(encoding, maxOutputLength) {
  const e = String(encoding || '').toLowerCase();
  const opts = Number.isFinite(maxOutputLength) ? { maxOutputLength } : undefined;
  if (e.includes('br')) return zlib.createBrotliDecompress(opts);
  if (e.includes('gzip')) return zlib.createGunzip(opts);
  if (e.includes('deflate')) return zlib.createInflate(opts);
  return null;
}

function once(rawUrl, opts, redirectsLeft) {
  return new Promise((resolve) => {
    let u;
    try { u = publicUrl(rawUrl); }
    catch (err) { return resolve({ status: null, text: null, error: err.code || 'bad-url' }); }
    const isHttps = u.protocol === 'https:';
    const mod = isHttps ? https : http;
    let settled = false;
    let headers;
    const done = (v) => { if (!settled) { settled = true; clearTimeout(timer); resolve({ ...v, headers }); } };

    const req = mod.request({
      hostname: u.hostname.replace(/^\[|\]$/g, ''),
      port: u.port || (isHttps ? 443 : 80),
      path: (u.pathname || '/') + (u.search || ''),
      method: opts.method,
      headers: {
        'user-agent': opts.userAgent,
        accept: opts.accept || '*/*',
        'accept-encoding': 'gzip, deflate, br',
        'accept-language': 'hu,en;q=0.8',
        ...opts.headers,
      },
      agent: isHttps ? agents.https : agents.http,
      lookup: publicLookup(opts.lookup), // A socket csak ellenőrzött, publikus IP-re kapcsolódhat.
      rejectUnauthorized: true,
    });

    const timer = setTimeout(() => {
      req.destroy();
      done({ status: null, text: null, error: 'timeout' });
    }, opts.timeoutMs);

    req.on('error', (err) => done({ status: null, text: null, error: String(err.code || err.message).slice(0, 60) }));

    req.on('response', (res) => {
      const status = res.statusCode;
      headers = res.headers;

      // POST-ot csak 307/308 visz tovább változatlanul; a többi GET-té alakulna.
      const redirect = REDIRECT.has(status) && (opts.method === 'GET' || status === 307 || status === 308);
      if (redirect && res.headers.location && redirectsLeft > 0) {
        let next;
        try { next = new URL(res.headers.location, u).href; }
        catch { res.destroy(); return done({ status, text: null, error: 'bad-redirect' }); }
        clearTimeout(timer);
        settled = true;
        res.destroy(); // Nem hagyunk korlátlan átirányítási törzset a háttérben olvasódni.
        return resolve(once(next, opts, redirectsLeft - 1));
      }

      if (status >= 400 && !opts.keepErrorBody) { res.destroy(); return done({ status, text: null, error: `http-${status}` }); }

      const cap = opts.cap || Infinity;
      const gunzip = decompressor(res.headers['content-encoding'], Number.isFinite(cap) ? cap + 65536 : Infinity);
      const stream = gunzip ? res.pipe(gunzip) : res;
      // Mindig a done() UTÁN hívandó: a bontás szinkron 'aborted' eseményt adhat, ami megelőzné az eredményt.
      const stopStreams = () => {
        if (gunzip) {
          res.unpipe(gunzip);
          gunzip.destroy();
        }
        res.destroy();
        req.destroy();
      };
      if (gunzip) {
        gunzip.on('error', () => {
          stopStreams();
          done({ status, text: null, error: 'decompress' });
        });
      }

      const dec = new TextDecoder('utf8', { fatal: false });
      let raw = '';
      let bytes = 0;      // tömörített, a hálózaton mért
      let chars = 0;      // kibontott
      let earlyExit = false;
      // A saját nyomunk (UA-visszaírás) kiszűrése MÉG A KORAI KILÉPÉS ELŐTT: enélkül
      // a letöltés a saját User-Agentünkre szakadna meg. A nyers szöveget gyűjtjük,
      // és csak a FRISS FARKOT szűrjük a mintavizsgálathoz — a teljes buffer
      // chunkonkénti újraszűrése O(n²) lenne. A visszaadott szöveg egyszer, a végén
      // van szűrve.
      const OVERLAP = 400;
      const clean = (t) => (opts.scrub ? opts.scrub(t) : t);

      stream.on('data', (chunk) => {
        if (settled) return;
        const piece = dec.decode(chunk, { stream: true });
        chars += chunk.length;
        raw += piece;

        if (opts.earlyExitRe) {
          const window = clean(raw.slice(-(piece.length + OVERLAP)));
          if (opts.earlyExitRe.test(window)) {
            earlyExit = true;
            done({ status, text: clean(raw), bytes, chars, url: u.href, earlyExit: true });
            return stopStreams();
          }
        }
        // Nyitva maradó SSE-folyam: a hívó dönti el, mikor van meg a válasz.
        if (opts.until && opts.until(raw)) {
          done({ status, text: clean(raw), bytes, chars, url: u.href });
          return stopStreams();
        }
        if (chars >= cap) {
          done({ status, text: clean(raw), bytes, chars, url: u.href, truncated: true });
          return stopStreams();
        }
      });
      res.on('data', (c) => { bytes += c.length; });
      stream.on('end', () => done({ status, text: clean(raw), bytes, chars, url: u.href, earlyExit }));
      stream.on('error', () => done({ status, text: clean(raw) || null, bytes, chars, url: u.href, error: 'stream' }));
      res.on('aborted', () => done({ status, text: clean(raw) || null, bytes, chars, url: u.href, error: earlyExit ? null : 'aborted' }));
    });

    req.end(opts.body);
  });
}

function get(url, opts = {}) {
  return once(url, {
    userAgent: opts.userAgent || 'WebMCPHU-Bot/0.2 (+https://webmcp.hu/meres)',
    timeoutMs: opts.timeoutMs || 12000,
    cap: opts.cap || 400 * 1024,
    earlyExitRe: opts.earlyExitRe || null,
    accept: opts.accept,
    method: opts.method || 'GET',
    headers: opts.headers,
    body: opts.body,
    keepErrorBody: opts.keepErrorBody || false,
    until: opts.until || null,
    lookup: opts.lookup,
    scrub: opts.scrub || null,   // ezt korábban elhagytam itt, és emiatt nem hatott
  }, opts.maxRedirects == null ? 5 : opts.maxRedirects);
}

module.exports = { get, agents };
