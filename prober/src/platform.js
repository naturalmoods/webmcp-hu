// Funnel C — platform-detektálás. A `homelux.hu` találat tanulsága: a magyar
// WebMCP-jelenlét nem egyedi fejlesztésekből jön, hanem PLATFORM-szintű
// bevezetésből (Shopify `shopify:webmcp_adapter_loaded`). Ha ez így van, akkor
// nem 33 ezer domaint kell böngészővel mérni, hanem meg kell tudni, mely
// platformok adják az adaptert — és onnan a platform használói mind találatok.
//
// Ezért ez a pass SZÁNDÉKOSAN sekély: EGY kérés domainenként, csak a HTML, JS
// bundle-ök nélkül. Az előszűrő 5,7 kérés / 577 KB per domain, ez ~1 / ~100 KB.
//
// Magyar szempontból a két legfontosabb platform nem a Shopify: a ShopRenter és
// az UNAS a magyar webshop-piac gerince (ezres nagyságrendű áruház mindkettőn).
// Ha bármelyik bevezeti az adaptert, az egy lépésben többszáz találat.
'use strict';

const { get } = require('./httpx');
const { makeSelfScrubber } = require('./scrub');

// Ujjlenyomatok a HTML törzsében. Sorrend = specifikusabb előbb.
const PLATFORMS = [
  // magyar platformok
  ['shoprenter', [/shoprenter\.hu/i, /cdn\.shoprenter\./i, /ShopRenter/]],
  ['unas',       [/unas\.hu/i, /shop\.unas\./i, /UNAS Online/i]],
  ['shopmania',  [/shopmania\.hu/i]],
  // nemzetközi kereskedelmi platformok
  ['shopify',    [/cdn\.shopify\.com/i, /myshopify\.com/i, /Shopify\.theme/, /shopify-features/i]],
  ['woocommerce',[/woocommerce/i, /wp-content\/plugins\/woocommerce/i]],
  ['magento',    [/\/static\/version\d+\//, /Magento_/i, /mage\/cookies/i]],
  ['prestashop', [/prestashop/i, /\/modules\/ps_/i]],
  ['bigcommerce',[/bigcommerce/i]],
  ['shopware',   [/shopware/i]],
  // oldalépítők
  ['wix',        [/wixstatic\.com/i, /_wixCssStates/i, /X-Wix-/i]],
  ['squarespace',[/static1\.squarespace\.com/i, /squarespace-cdn/i]],
  ['webflow',    [/webflow\.com/i, /wf-domain/i]],
  // CMS-ek
  ['wordpress',  [/wp-content/i, /wp-includes/i, /wp-json/i]],
  ['drupal',     [/drupal/i, /sites\/default\/files/i]],
  ['joomla',     [/joomla/i, /\/media\/jui\//i]],
  ['typo3',      [/typo3/i]],
  // keretrendszerek (nem platform, de hasznos jel)
  ['next.js',    [/\/_next\/static\//]],
  ['nuxt',       [/__NUXT__/, /\/_nuxt\//]],
  ['astro',      [/astro-island/, /astro-route-announcer/]],
];

// WebMCP-jelek, ERŐSSÉG szerint. A különbségtétel nem kozmetikai: a puszta
// `webmcp` szó egy magyar szakcikkben is előfordul, a `document.modelContext`
// viszont csak kódban. Böngészőbe csak az erős jelek mennek kandidátként; a
// gyengék külön listára, mert ott az említés is lehet érdekes (blog, dokumentáció),
// de nem regiszter-sor.
const WEBMCP_SIGNALS = [
  ['shopify-adapter', /shopify:webmcp_adapter|shopify\.webmcp_adapter/i,          'strong'],
  ['modelcontext',    /document\.modelContext|navigator\.modelContext/,           'strong'],
  ['registertool',    /\.registerTool\s*\(|registerTool\s*:/,                     'strong'],
  ['webmcp-mention',  /webmcp/i,                                                   'weak'],
  ['registertool-word', /registerTool/,                                           'weak'],
];

function detectPlatform(html) {
  // A beágyazott Font Awesome CSS márkaikonjai (.fa-drupal, .fa-shopify…) nem platformjelek.
  html = html.replace(/\bfa-[a-z0-9-]+/gi, '');
  const found = [];
  for (const [name, needles] of PLATFORMS) {
    if (needles.some((re) => re.test(html))) found.push(name);
  }
  return found;
}

function detectWebmcp(html) {
  const signals = [];
  for (const [name, re] of WEBMCP_SIGNALS) {
    if (re.test(html)) signals.push(name);
  }
  return signals;
}

const STRENGTH = new Map(WEBMCP_SIGNALS.map(([name, , s]) => [name, s]));
const strongest = (signals) => (signals.some((s) => STRENGTH.get(s) === 'strong') ? 'strong' : signals.length ? 'weak' : null);

// A lang attribútum és a <title> a magyar-ellenőrzéshez (src/hungarian.js).
function extractMeta(html) {
  const lang = /<html[^>]+lang=["']?([a-z-]+)/i.exec(html);
  const title = /<title[^>]*>([\s\S]{0,300}?)<\/title>/i.exec(html);
  const desc = /<meta[^>]+name=["']description["'][^>]+content=["']([^"']{0,500})/i.exec(html);
  return {
    lang: lang ? lang[1].toLowerCase() : null,
    title: title ? title[1].replace(/\s+/g, ' ').trim() : null,
    description: desc ? desc[1].trim() : null,
  };
}

function analyze(html) {
  const webmcp = detectWebmcp(html);
  return {
    platforms: detectPlatform(html),
    webmcp,
    strength: strongest(webmcp),
    ...extractMeta(html),
  };
}

// Levágott, streamelt letöltés. A `homelux.hu`-n mérve az adapter a HTML
// 168 KB-jánál van (a 2,09 MB-os fájl 7,8%-ánál), ezért 400 KB-os plafon 2,4×
// ráhagyással fedi a megfigyelt esetet — és ~5× kevesebb sávot használ, mint a
// teljes letöltés. Ha egy WebMCP-jel előbb előkerül, azonnal elvágjuk.
// A plafon elérése `truncated`-ként rögzül: az ilyen, jel nélküli domain
// BIZONYTALAN, nem "tiszta" — enélkül a statisztika többet állítana, mint amit
// megmértünk.
const HTML_CAP = 400 * 1024;
const ANY_WEBMCP = /webmcp|modelContext|registerTool/i;

const scrubbers = new Map();
const scrubberFor = (ua) => {
  if (!scrubbers.has(ua)) scrubbers.set(ua, makeSelfScrubber(ua));
  return scrubbers.get(ua);
};

async function fetchCapped(url, { userAgent, timeoutMs, lookup }) {
  const r = await get(url, { userAgent, timeoutMs, lookup, cap: HTML_CAP, earlyExitRe: ANY_WEBMCP,
    scrub: scrubberFor(userAgent), accept: 'text/html,application/xhtml+xml,*/*' });
  if (r.error && !r.text) return { status: r.status, html: null, error: r.error };
  return { status: r.status, html: r.text || '', bytes: r.bytes || 0, chars: r.chars || 0, url: r.url || url, truncated: !!r.truncated };
}

module.exports = { analyze, detectPlatform, detectWebmcp, extractMeta, fetchCapped, PLATFORMS, WEBMCP_SIGNALS, HTML_CAP };
