// Egy oldal megmérése. A runner sandboxolt Chromiumot és DNS-pinninges
// CONNECT-proxyt ad; a HTTPS-t végig a böngésző ellenőrzi, nincs TLS-MITM.
'use strict';

const fs = require('fs');
const path = require('path');
const { checkRobots } = require('./robots');
const { validateTools } = require('./tools');

const SHIM = fs.readFileSync(path.join(__dirname, '..', 'shim.js'), 'utf8');

// Sose futtatunk toolt idegen oldalon (1. szakasz: jogi és etikai határ), és a
// nehéz médiát opcionálisan kihagyjuk — kevesebb kérés a mért oldal szerverének.
const HEAVY = new Set(['image', 'media', 'font']);

async function probeOne(browser, target, cfg) {
  const url = target.url || `https://${target.host}`;
  const host = target.host || new URL(url).hostname;
  const startedAt = new Date().toISOString();
  const t0 = Date.now();

  const out = {
    host,
    url,
    startedAt,
    status: 'error',        // 'live' | 'clean' | 'error' | 'blocked'
    httpStatus: null,
    title: null,
    description: null,
    tools: [],
    surface: null,
    api: null,
    error: null,
    robots: null,
    graceExtraUsed: false,
    ms: 0,
  };

  const robots = await checkRobots(url, cfg);
  out.robots = robots.reason;
  if (!robots.allowed) {
    out.status = robots.dead ? 'error' : 'blocked';
    out.error = robots.reason;
    out.ms = Date.now() - t0;
    return out;
  }

  let ctx;
  try {
    ctx = await browser.newContext({
      userAgent: cfg.userAgent,
      // Mint a httpx: a nyelvet egyeztető oldalak a magyar változatot adják (pl. solveport.app).
      locale: 'hu-HU',
      viewport: { width: 1280, height: 900 },
      javaScriptEnabled: true,
    });
    await ctx.addInitScript(SHIM);
    if (cfg.blockAssets) {
      await ctx.route('**/*', (route) =>
        HEAVY.has(route.request().resourceType()) ? route.abort() : route.continue()
      );
    }

    const page = await ctx.newPage();
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: cfg.navTimeoutMs });
    out.httpStatus = res ? res.status() : null;
    out.url = page.url();

    try {
      await page.waitForLoadState('networkidle', { timeout: cfg.networkIdleMs });
    } catch { /* networkidle sosem áll be az élő pollingos oldalakon — nem hiba */ }

    await page.waitForTimeout(cfg.graceMs);
    let caps = await capture(page);

    // Feltételes ráadás-grace. FIGYELEM, ez a terv 4. F0-tanulságának javítása:
    // a `demos.telerik.com`-ot NEM lassú Blazor-boot buktatta el (mérve 2026-09-07:
    // 51s várakozás után is 0 tool, és a lap egyszer sem nyúlt a felülethez —
    // 301-el a www.telerik.com marketing-oldalára megy). Nincs tehát mért esetünk,
    // amit a ráadás megfogna.
    // Ezért a ráadás NEM jár mindenkinek: a domainek ~99,9%-a toolok nélküli, így
    // a "csak ha üres" feltétel a gyakorlatban MINDENKIRE érvényes lenne, és
    // megduplázná a heti futást (Tier A: +2 óra). Csak ott várunk tovább, ahol
    // van rá okunk: az előszűrő statikus találata (expectTools), vagy explicit
    // GRACE_EXTRA_ALWAYS.
    const deservesExtra = target.expectTools === true || cfg.graceExtraAlways;
    if (caps.length === 0 && cfg.graceExtraMs > 0 && deservesExtra) {
      const ready = await page.evaluate(() => document.readyState).catch(() => null);
      if (ready === 'complete') {
        out.graceExtraUsed = true;
        await page.waitForTimeout(cfg.graceExtraMs);
        caps = await capture(page);
      }
    }

    const meta = await page
      .evaluate(() => ({
        title: document.title || null,
        description:
          (document.querySelector('meta[name="description"]') || {}).content ||
          (document.querySelector('meta[property="og:description"]') || {}).content ||
          null,
        lang: document.documentElement.lang || null,
      }))
      .catch(() => ({}));

    out.title = clip(meta.title, 300);
    out.description = clip(meta.description, 1000);
    out.lang = meta.lang || null;
    out.tools = dedupe(caps);
    out.surface = uniqJoin(out.tools.map((t) => t.surface));
    out.api = uniqJoin(out.tools.map((t) => t.api));

    // 'clean' = SIKERES betöltés toolok nélkül, és ez bizonyíték az eltűnésre
    // (az ingest-core ilyenkor removed_at-ot ír). Egy 404-es vagy 5xx-es lap
    // NEM ilyen: az is renderel HTML-t, de semmit nem bizonyít a toolokról.
    // Enélkül egy átmeneti hibalap letörli egy élő oldal teljes tool-történetét.
    if (out.httpStatus != null && out.httpStatus >= 400) {
      out.status = out.tools.length ? 'live' : 'error';
      if (!out.tools.length) out.error = `http-${out.httpStatus}`;
    } else {
      out.status = out.tools.length ? 'live' : 'clean';
    }
  } catch (err) {
    out.status = 'error';
    out.error = String(err && err.message ? err.message : err).split('\n')[0].slice(0, 200);
  } finally {
    if (ctx) await ctx.close().catch(() => {});
    out.ms = Date.now() - t0;
  }
  return out;
}

function capture(page) {
  return page.evaluate(() => {
    const tools = window.__WEBMCP_PROBE__ ? window.__WEBMCP_PROBE__() : [];
    if (!Array.isArray(tools) || tools.length > 512) throw new Error('invalid-tool-metadata: tool count');
    const encoded = JSON.stringify(tools);
    if (encoded.length > 2 * 1024 * 1024) throw new Error('invalid-tool-metadata: capture size');
    return JSON.parse(encoded);
  });
}

// Ugyanaz a tool többször is regisztrálhat (F0: 465 nyers vs. 441 egyeztetett).
// A tárolt darabszám mindig a deduplikált — a nyerset csak diagnosztikaként őrizzük.
function dedupe(caps) {
  const seen = new Map();
  for (const c of validateTools(caps)) {
    const key = c.name;
    if (!seen.has(key)) seen.set(key, { ...c, rawCount: 1 });
    else seen.get(key).rawCount++;
  }
  return [...seen.values()];
}

const clip = (s, n) => (typeof s === 'string' && s.length ? s.slice(0, n) : null);
const uniqJoin = (xs) => {
  const u = [...new Set(xs.filter(Boolean))];
  return u.length ? u.join(',') : null;
};

module.exports = { probeOne, dedupe };
