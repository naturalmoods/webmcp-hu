// Letölti a webhelyikonokat a public/site-icons/ könyvtárba, hogy a látogató böngészője ne kérjen
// le semmit harmadik féltől. A katalógus minden bejegyzésére fut. Jelöltek: a src/data/site-icons.json-ban
// esetleg rögzített ikon, a kezdőlap <link rel="icon"> és apple-touch-icon hivatkozásai, végül a
// /favicon.ico; a legnagyobb nyer. Ha egy webhely épp nem elérhető, a korábban mentett ikonja marad.
// Minden ikont sandboxolt, hálózat nélküli Chromiumban egységes 128 px-es PNG-vé rajzolunk. Így SVG-t sem
// szolgálunk ki (a saját originünkről szkriptet futtathatna; <img>-ként a szkriptje nem fut).
// Minden hálózati kérés a prober SSRF-védett DNS-pinninges rétegén megy, robots.txt-tisztelettel és méretkorláttal.
// Használat (a web/ könyvtárból): node scripts/fetch-site-icons.mjs
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const require = createRequire(import.meta.url);
const { publicUrl, publicLookup } = require('../../prober/src/network.js');
const { checkRobots } = require('../../prober/src/robots.js');

const TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/x-icon', 'image/vnd.microsoft.icon', 'image/svg+xml']);
const REDIRECT = new Set([301, 302, 303, 307, 308]);
const HOST_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/;
const MAX_OUTPUT_BYTES = 64 * 1024;
const MAX_HTML_BYTES = 512 * 1024;
const MAX_ICON_DOWNLOAD_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 5;
const SIZE = 128;
const USER_AGENT = 'WebMCPHU-Bot/0.2 (+https://webmcp.hu/meres)';
const ROBOTS_CFG = { respectRobots: true, userAgent: USER_AGENT, robotsTimeoutMs: 10_000 };

export const isSafeHost = (host) => typeof host === 'string' && HOST_RE.test(host);

// Shopify CDN: a régi témák a fájlnévbe írják a méretet (logo_32x32.png), ezt levágva az eredeti
// feltöltést kapjuk; az újabbaknál a width/height paraméter a kért méret (a forrásnál nagyobbat nem ad).
export const sized = (url) => {
  const u = publicUrl(url);
  if (!u.pathname.includes('/cdn/shop/')) return u.href;
  u.pathname = u.pathname.replace(/_\d+x\d*(?=\.\w+$)/, '');
  u.searchParams.set('width', String(SIZE));
  if (u.searchParams.has('height')) u.searchParams.set('height', String(SIZE));
  return u.href;
};

export const extractIconLinks = (html, baseUrl) =>
  [...html.matchAll(/<link\b[^>]*>/gi)]
    .map(([tag]) => tag)
    .filter((tag) => /\brel=["']?[^"'>]*\b(icon|apple-touch-icon)\b/i.test(tag))
    .map((tag) => tag.match(/\bhref=["']?([^"'\s>]+)/i)?.[1])
    .filter(Boolean)
    .flatMap((href) => {
      try {
        return [publicUrl(new URL(href.replaceAll('&amp;', '&'), baseUrl).href).href];
      } catch {
        return [];
      }
    })
    .concat(publicUrl(new URL('/favicon.ico', baseUrl).href).href);

function decompressor(encoding, maxOutputLength) {
  const e = String(encoding || '').toLowerCase();
  const opts = { maxOutputLength };
  if (e.includes('br')) return zlib.createBrotliDecompress(opts);
  if (e.includes('gzip')) return zlib.createGunzip(opts);
  if (e.includes('deflate')) return zlib.createInflate(opts);
  return null;
}

// SSRF-védett, méretkorlátos bináris/szöveg letöltés publikus IP-re és ellenőrzött átirányításokra.
export function safeFetch(rawUrl, { maxBytes = MAX_ICON_DOWNLOAD_BYTES, accept = '*/*', lookup = undefined, redirectsLeft = MAX_REDIRECTS } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = publicUrl(rawUrl);
    } catch (error) {
      return reject(error);
    }
    const isHttps = u.protocol === 'https:';
    const mod = isHttps ? https : http;
    let settled = false;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(val);
    };

    const req = mod.request({
      hostname: u.hostname.replace(/^\[|\]$/g, ''),
      port: u.port || (isHttps ? 443 : 80),
      path: (u.pathname || '/') + (u.search || ''),
      method: 'GET',
      headers: {
        'user-agent': USER_AGENT,
        accept,
        'accept-encoding': 'gzip, deflate, br',
      },
      lookup: publicLookup(lookup),
      rejectUnauthorized: true,
      agent: false,
    });

    const timer = setTimeout(() => {
      req.destroy();
      finish(reject, new Error('timeout'));
    }, TIMEOUT_MS);

    req.on('error', (error) => finish(reject, error));

    req.on('response', (res) => {
      const status = res.statusCode ?? 0;
      if (REDIRECT.has(status) && res.headers.location) {
        res.destroy();
        if (redirectsLeft <= 0) return finish(reject, new Error('too many redirects'));
        let next;
        try {
          next = publicUrl(new URL(res.headers.location, u).href).href;
        } catch (error) {
          return finish(reject, error);
        }
        clearTimeout(timer);
        settled = true;
        safeFetch(next, { maxBytes, accept, lookup, redirectsLeft: redirectsLeft - 1 }).then(resolve, reject);
        return;
      }

      const contentType = res.headers['content-type']?.split(';')[0]?.trim().toLowerCase() ?? '';
      if (status < 200 || status >= 300) {
        res.destroy();
        return finish(reject, new Error(`${status} ${contentType}`));
      }

      const gunzip = decompressor(res.headers['content-encoding'], maxBytes + 65536);
      const stream = gunzip ? res.pipe(gunzip) : res;
      const stop = () => {
        if (gunzip) {
          res.unpipe(gunzip);
          gunzip.destroy();
        }
        res.destroy();
        req.destroy();
      };
      if (gunzip) {
        gunzip.on('error', () => {
          stop();
          finish(reject, new Error('decompress error'));
        });
      }

      const chunks = [];
      let total = 0;
      stream.on('data', (chunk) => {
        if (settled) return;
        total += chunk.length;
        if (total > maxBytes) {
          stop();
          return finish(reject, new Error(`túl nagy válasz: >${maxBytes} bájt`));
        }
        chunks.push(chunk);
      });
      stream.on('end', () => finish(resolve, { status, url: u.href, contentType, body: Buffer.concat(chunks) }));
      stream.on('error', (error) => {
        stop();
        finish(reject, error);
      });
    });

    req.end();
  });
}

async function discover(host) {
  const robots = await checkRobots(`https://${host}/`, ROBOTS_CFG);
  if (!robots.allowed) throw new Error(`robots: ${robots.reason}`);
  const response = await safeFetch(`https://${host}/`, {
    maxBytes: MAX_HTML_BYTES,
    accept: 'text/html,application/xhtml+xml,*/*',
  });
  return extractIconLinks(response.body.toString('utf8'), response.url);
}

async function download(url) {
  const response = await safeFetch(url, { maxBytes: MAX_ICON_DOWNLOAD_BYTES, accept: 'image/*,*/*;q=0.8' });
  if (!TYPES.has(response.contentType)) throw new Error(`${response.status} ${response.contentType}`);
  return { type: response.contentType, body: response.body };
}

async function main() {
  const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
  const pinned = await readJson('../src/data/site-icons.json');
  const hosts = (await readJson('../src/data/catalog.json')).entries.map((e) => e.host).filter(isSafeHost);
  const previous = { files: await readJson('../src/data/site-icon-files.json'), sizes: await readJson('../src/data/site-icon-sizes.json') };
  const outDir = new URL('../public/site-icons/', import.meta.url);

  let browser;
  let context;
  const openPage = async () => {
    if (!browser) {
      browser = await chromium.launch({ headless: true, chromiumSandbox: true });
      context = await browser.newContext({ viewport: { width: SIZE, height: SIZE }, javaScriptEnabled: false });
      // A renderelés csak beágyazott data: URL-ből dolgozik; minden külső hálózati kérés tiltott.
      await context.route('**/*', (route) => route.abort());
    }
    return context.newPage();
  };

  // A kép tényleges mérete; az SVG bármekkora lehet, ezért mindig nyer.
  const measure = async ({ type, body }) => {
    if (type === 'image/svg+xml') return Infinity;
    const p = await openPage();
    try {
      await p.setContent(`<img src="data:${type};base64,${body.toString('base64')}">`);
      return await p.locator('img').evaluate(async (img) => { await img.decode(); return Math.min(img.naturalWidth, img.naturalHeight); });
    } finally {
      await p.close();
    }
  };
  const render = async ({ type, body }) => {
    const p = await openPage();
    try {
      await p.setContent(`<style>html,body{margin:0;background:transparent}img{display:block;width:${SIZE}px;height:${SIZE}px;object-fit:contain}</style><img src="data:${type};base64,${body.toString('base64')}">`);
      await p.locator('img').evaluate((img) => img.decode());
      return await p.screenshot({ omitBackground: true, type: 'png' });
    } finally {
      await p.close();
    }
  };

  await mkdir(outDir, { recursive: true });
  // A katalógusból kikerült webhelyek ikonjai mennek.
  for (const file of await readdir(outDir)) {
    const host = file.replace(/\.png$/, '');
    if (!hosts.includes(host) && isSafeHost(host)) await rm(new URL(file, outDir));
  }

  const saved = {};
  // A forrásikon mérete pixelben (SVG-nél SIZE), hogy a logófal csak éles ikont válasszon.
  const sizes = {};
  try {
    for (const host of hosts) {
      const found = await discover(host).catch(() => []);
      const candidates = [...new Set([pinned[host], ...found].filter(Boolean).flatMap((u) => {
        try { return [sized(u)]; } catch { return []; }
      }))];
      let best;
      for (const candidate of candidates) {
        try {
          const image = await download(candidate);
          const size = await measure(image);
          if (!best || size > best.size) best = { ...image, size, url: candidate };
        } catch (error) {
          console.warn(`jelölt kihagyva: ${host} ${candidate} (${error.message})`);
        }
      }
      try {
        if (!best) throw new Error('nincs használható ikon');
        const body = await render(best);
        if (body.length > MAX_OUTPUT_BYTES) throw new Error(`túl nagy: ${body.length} bájt`);
        await writeFile(new URL(`${host}.png`, outDir), body);
        saved[host] = `/site-icons/${host}.png`;
        sizes[host] = best.size === Infinity ? SIZE : best.size;
        console.log(`${host}: ${best.size === Infinity ? 'SVG' : `${best.size} px`}`);
      } catch (error) {
        if (previous.files[host]) {
          saved[host] = previous.files[host];
          sizes[host] = previous.sizes[host];
        }
        console.warn(`kihagyva: ${host} (${error.message})${saved[host] ? ', a korábbi ikon marad' : ''}`);
      }
    }
  } finally {
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
  }
  await writeFile(new URL('../src/data/site-icon-files.json', import.meta.url), `${JSON.stringify(saved, null, 2)}\n`);
  await writeFile(new URL('../src/data/site-icon-sizes.json', import.meta.url), `${JSON.stringify(sizes, null, 2)}\n`);
  console.log(`${Object.keys(saved).length}/${hosts.length} webhelynek van ikonja`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
