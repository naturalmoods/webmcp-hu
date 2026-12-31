// A platform-detektor tesztjei. A minták VALÓS megfigyelésekből származnak
// (2026-09-07: homelux.hu, allbirds.com, koio.co Shopify-adaptere; gymbeam.hu
// saját implementációja), de a fixture-ök szintetikusak — nem tárolunk idegen
// oldalak HTML-jét a repóban.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { analyze, detectPlatform, detectWebmcp, extractMeta } = require('../src/platform');

const SHOPIFY_ADAPTER = `<!doctype html><html lang="hu"><head><title>homelux</title>
<script src="https://cdn.shopify.com/s/files/1/theme.js"></script></head><body>
<script>(()=>{var d="shopify:webmcp_adapter_loaded",n=Symbol.for("shopify.webmcp_adapter_loading");
function u(){return typeof(document.modelContext||window.navigator?.modelContext)?.registerTool=="function"}})();</script>
</body></html>`;

const CUSTOM_NAVIGATOR = `<!doctype html><html lang="hu-HU"><head><title>GymBeam</title>
<meta name="description" content="Sporttáplálék és fitnesz kiegészítők"></head><body>
<script>navigator.modelContext.registerTool({name:"search_products"})</script></body></html>`;

const PLAIN_SHOPIFY = `<html lang="en"><head><script src="https://cdn.shopify.com/x.js"></script></head><body>bolt</body></html>`;
const SHOPRENTER = `<html lang="hu"><head><link href="https://cdn.shoprenter.hu/style.css"></head><body>ShopRenter</body></html>`;

test('felismeri a Shopify platform-adaptert', () => {
  const a = analyze(SHOPIFY_ADAPTER);
  assert.deepEqual(a.platforms, ['shopify']);
  assert.ok(a.webmcp.includes('shopify-adapter'), 'az adapter-jel a platform-szintű bevezetés árulkodó nyoma');
  assert.ok(a.webmcp.includes('modelcontext'));
  assert.equal(a.lang, 'hu');
  assert.equal(a.title, 'homelux');
});

test('felismeri a saját implementációt navigator.modelContext-en', () => {
  const a = analyze(CUSTOM_NAVIGATOR);
  assert.ok(a.webmcp.includes('modelcontext'));
  assert.ok(!a.webmcp.includes('shopify-adapter'), 'nem platform-adapter');
  assert.equal(a.lang, 'hu-hu');
  assert.match(a.description, /Sporttáplálék/);
});

test('Shopify WebMCP-jel nélkül: platform igen, jel nem', () => {
  const a = analyze(PLAIN_SHOPIFY);
  assert.deepEqual(a.platforms, ['shopify']);
  assert.deepEqual(a.webmcp, []);
  assert.equal(a.strength, null);
});

test('felismeri a magyar platformokat', () => {
  assert.deepEqual(detectPlatform(SHOPRENTER), ['shoprenter']);
  assert.deepEqual(detectPlatform('<html><body>shop.unas.hu</body></html>'), ['unas']);
});

test('a Font Awesome márkaikonok osztályneve nem platformjel', () => {
  const css = '<style>.fa-shopify:before{content:"\\f957"}.fa-drupal:before{}.fa-typo3:before{}</style>';
  assert.deepEqual(detectPlatform(`${css}<link href="/wp-content/x.css">`), ['wordpress']);
});

test('a WebMCP-jelek sorrendje a specifikusabbtól indul', () => {
  const s = detectWebmcp('shopify:webmcp_adapter_loaded document.modelContext .registerTool(');
  assert.equal(s[0], 'shopify-adapter');
});

test('üres/HTML nélküli bemenet nem dob', () => {
  assert.deepEqual(analyze('').platforms, []);
  assert.equal(extractMeta('<html>').lang, null);
});

// Regressziós tesztek a saját-nyom hibaosztályra (2026-09-07, 3 valós hamis pozitív).
const { makeSelfScrubber } = require('../src/scrub');
const UA = 'WebMCPHU-Bot/0.2 (+https://webmcp.hu/meres)';
const scrub = makeSelfScrubber(UA);

test('a visszaírt saját User-Agent NEM WebMCP-jel', () => {
  const echoes = [
    `<html lang="hu-HU" data-useragent="${UA}">`,                                    // solecall.hu
    `{"gameUrl":"https://x.com/p.php?dn=gerlo.hu&ua=${encodeURIComponent(UA)}"}`,     // www.gerlo.hu
    `{"useragent":"${UA.replace(/\//g, '\\/')}"}`,                                   // matramuzeum.nhmus.hu
  ];
  for (const html of echoes) {
    assert.deepEqual(analyze(scrub(html)).webmcp, [], `saját nyom nem jel: ${html.slice(0, 45)}`);
  }
});

test('a ránk mutató link és a puszta említés csak GYENGE jel, nem kandidát', () => {
  const a = analyze(scrub('<a href="https://webmcp.hu/regiszter">magyar WebMCP-regiszter</a>'));
  assert.equal(a.strength, 'weak', 'említés nem kerül a böngészős kandidátok közé');
  const cikk = analyze(scrub('<article>Mi az a WebMCP és miért számít? A registerTool hívás…</article>'));
  assert.equal(cikk.strength, 'weak', 'egy szakcikk a WebMCP-ről nem implementáció');
});

test('a szűrés nem rontja el a valódi találatot', () => {
  const a = analyze(scrub(SHOPIFY_ADAPTER));
  assert.ok(a.webmcp.includes('shopify-adapter'));
  assert.equal(a.strength, 'strong');
  const b = analyze(scrub(CUSTOM_NAVIGATOR));
  assert.ok(b.webmcp.includes('modelcontext'));
  assert.equal(b.strength, 'strong');
});
