import { test, expect } from '@playwright/test';
import { pick, picked } from './helpers';
import { publishedSites, displayName, catalogStats, catalogSiteDetail } from '../src/lib/catalog.ts';
import { huDate } from '../src/lib/snapshot.ts';
import { huFrom } from '../src/lib/hu.ts';

const sites = publishedSites();
const collator = new Intl.Collator('hu', { sensitivity: 'base', numeric: true });

for (const width of [320, 390, 414, 768, 1024, 1440]) {
  test(`főoldal: ${width}px, tördelődő képesség-feliratok, nincs vízszintes görgetés`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);
    const scrollers = await page.locator('main *').evaluateAll(els => els.filter(el => el.clientWidth > 40 && el.scrollWidth > el.clientWidth + 1).map(el => el.className));
    expect(scrollers).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // A görgetősáv helye foglalt (scrollbar-gutter), ezért a tartalom a sáv nélküli szélességet tölti ki.
    const inner = await page.evaluate(() => document.body.getBoundingClientRect().width);
    for (const selector of ['.home-hero', '.catalog']) {
      const box = await page.locator(selector).boundingBox();
      expect(box!.x).toBeCloseTo(0, 0);
      expect(box!.width).toBeCloseTo(inner, 0);
    }
    if (width === 1440) {
      const heading = await page.locator('h1').evaluate(el => ({ height: el.getBoundingClientRect().height, lineHeight: parseFloat(getComputedStyle(el).lineHeight) }));
      expect(heading.height).toBeCloseTo(heading.lineHeight, 0);
      const search = (await page.locator('#katalogus-kereso').boundingBox())!;
      // A logófal és a cím után a kereső és a témakörök az első képernyőn vannak.
      const topics = (await page.locator('#katalogus-kategoria').boundingBox())!;
      expect(search.y + search.height).toBeLessThan(900);
      expect(topics.y).toBeLessThan(900);
    }
    if (width <= 414) {
      const first = page.locator('.site-row').first();
      const name = (await first.locator('.site-name').boundingBox())!;
      const summary = (await first.locator('.site-summary').boundingBox())!;
      expect(summary.y).toBeGreaterThanOrEqual(name.y + name.height);
    }
  });
}

// Az alapcsomagos (legnagyobb platformcsoport, közös képességkészlet) soroknál a platform és a
// képességlista nem ismétlődik; az eltérő soroknál látszik.
const baseKey = 'shopify';
const baseCaps = (() => {
  const members = sites.filter(s => s.measured.platform.join('+') === baseKey);
  return members[0]!.capabilities.map(c => c.label).filter(l => members.every(s => s.capabilities.some(c => c.label === l)));
})();
const isBase = (s: (typeof sites)[number]) => s.measured.platform.join('+') === baseKey
  && s.capabilities.length === baseCaps.length && s.capabilities.every(c => baseCaps.includes(c.label));

test('alapcsomagos sor: leírás és kategória, ismétlődő platform és képességlista nélkül; eltérő sor: mindkettő látszik', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('h1')).toHaveText('Magyar WebMCP katalógus');
  for (const site of sites.filter(isBase).slice(0, 3)) {
    const row = page.locator(`.site-row[data-host="${site.host}"]`);
    const capabilities = site.capabilities.map(c => c.label);
    const summary = row.locator('.site-summary');
    await expect(row.locator('h3')).toHaveText(displayName(site));
    await expect(row.locator('.site-domain')).toHaveText(site.host);
    await expect(summary.locator('.site-description')).toHaveText(site.curated.description!);
    expect((await summary.locator('.site-description').boundingBox())!.height).toBeGreaterThan(10);
    expect(isBase(site)).toBe(true);
    await expect(summary.locator('.site-capabilities')).toHaveCount(0);
    for (const label of capabilities) await expect(summary).toContainText(label);
    const summaryText = await summary.innerText();
    for (const tool of catalogSiteDetail(site.host).tools) expect(summaryText).not.toContain(tool.name);
    await expect(row.locator('.site-platform')).toHaveCount(0);
    await expect(row.locator('.site-category')).toHaveText(site.curated.category!);
    await expect(row.locator('.site-status, time')).toHaveCount(0);
  }
  const other = sites.find(s => !isBase(s) && s.capabilities.length > 0)!;
  const otherRow = page.locator(`.site-row[data-host="${other.host}"]`);
  await expect(otherRow.locator('.site-capabilities')).toContainText(other.capabilities[0]!.label);
  if (other.measured.platform.join('+') !== baseKey && other.measured.platform.length) await expect(otherRow.locator('.site-platform')).toBeVisible();
  await expect(page.locator('.site-footer')).toContainText(`Utolsó mérés: ${huDate(catalogStats().measuredAt)}`);
  await expect(page.locator('.site-footer').getByRole('link', { name: 'GitHub' })).toHaveAttribute('href', 'https://github.com/naturalmoods/webmcp-hu');
});

test('mobilon a kategóriák tördelődnek, darabszámuk valós, nincs rejtett vízszintes görgetés', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.locator('#katalogus-temakorok summary').click();
  const cats = page.locator('#katalogus-kategoria');
  const buttons = await cats.locator('label').evaluateAll(els => els.map(el => Math.round(el.getBoundingClientRect().top)));
  expect(new Set(buttons).size).toBeGreaterThan(1);
  expect(await cats.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  for (const c of catalogStats().categories) await expect(cats.locator(`[data-category="${c.category}"] .filter-count`)).toHaveText(String(c.count));
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe('auto');
});

test('platformnézet: közös magyar képességek, szűrés után üres csoport nincs', async ({ page }) => {
  await page.goto('/');
  await page.locator('#katalogus-sorrend').selectOption('platform');
  const shopify = page.locator('.platform-group[data-group-platform="shopify"]');
  const wordpress = page.locator('.platform-group[data-group-platform="wordpress"]');
  await expect(shopify).toBeVisible();
  const members = sites.filter(s => s.measured.platform.join('+') === 'shopify');
  const common = members[0]!.capabilities.map(c => c.label).filter(label => members.every(s => s.capabilities.some(c => c.label === label)));
  await expect(page.locator('.platform-note[data-note-platform="shopify"] .platform-capabilities')).toHaveText(`Közös észlelt képességek: ${common.join(', ')}`);
  await expect(shopify.locator('.platform-total')).toHaveText(`${sites.filter(s => s.measured.platform.join('+') === 'shopify').length} oldal`);
  const firstLink = page.locator('.site-link').first();
  await expect(firstLink).toHaveAttribute('aria-describedby', /platform-\d+-capabilities/);
  await page.locator('#katalogus-kereso').fill('onlineugynokseg.hu');
  await expect(shopify).toBeHidden();
  await expect(wordpress).toBeVisible();
  await expect(wordpress.locator('.platform-total')).toHaveText('1 oldal');
  await page.locator('#katalogus-kereso').fill('nincsilyen');
  await expect(page.locator('.platform-group:visible')).toHaveCount(0);
  await page.locator('#katalogus-torles').click();
  await expect(page.locator('.platform-group:visible')).toHaveCount(new Set(sites.map(s => s.measured.platform.join('+'))).size);
  await expect(page.locator('#katalogus-sorrend')).toHaveValue('platform');
  await page.locator('#katalogus-sorrend').selectOption('name');
  await expect(page.locator('.platform-group:visible')).toHaveCount(0);
  await expect(page.locator('.site-summary:visible')).toHaveCount(sites.length);
});

test('tiltólista, megtartott betűk, semleges színek és látható sorfókusz', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  // Kép csak webhelylogó lehet (kártyán vagy a logófalon); a kártya nyila CSS-ből jön, nem szöveg.
  await expect(page.locator('.home-numbers, .home-hero em, main img:not(.site-logo img, .logo-tile img), main svg:not(.catalog-label svg)')).toHaveCount(0);
  expect(await page.locator('main').innerText()).not.toMatch(/→|✨|eszköz →/);
  expect(await page.locator('h1').evaluate(el => getComputedStyle(el).fontFamily)).toContain('Geist Variable');
  expect(await page.locator('body').evaluate(el => getComputedStyle(el).fontFamily)).toContain('Geist Variable');
  expect(await page.locator('.site-domain').first().evaluate(el => getComputedStyle(el).fontFamily)).toContain('Geist Mono');
  expect(await page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(251, 250, 248)');
  expect(await page.locator('h1').evaluate(el => getComputedStyle(el).color)).toBe('rgb(17, 17, 17)');
  // Kék csak az aktív vezérlőn: a logó és az alapállapotú szűrő semleges.
  expect(await page.locator('.wordmark').evaluate(el => getComputedStyle(el).color)).toBe('rgb(17, 17, 17)');
  expect(await page.locator('#katalogus-kategoria label:has(:checked)').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(29, 78, 216)');
  const violations = await page.locator('main *').evaluateAll(els => els.filter(el => {
    const css = getComputedStyle(el);
    // Árnyék csak a logócsempén és a keresőn; kerekítés a keresőn és a legördülőkön engedett.
    if (el.matches('.logo-tile, .catalog-search-area, .site-row')) return false;
    return css.boxShadow !== 'none' || css.backgroundImage.includes('gradient') || (el.matches('button,input:not(.catalog-search),select:not(#katalogus-motor, #katalogus-sorrend)') && parseFloat(css.borderRadius) > 4);
  }).map(el => el.className));
  expect(violations).toEqual([]);
  const link = page.locator('.site-link').first();
  // Billentyűs bejárást szimulálunk: egérkattintás után a programozott fókusz nem :focus-visible.
  await page.keyboard.press('Shift');
  await link.focus();
  expect(await link.evaluate(el => getComputedStyle(el).outlineStyle)).not.toBe('none');
  await page.keyboard.press('Enter');
  await expect(page.locator('.er-tool')).toHaveCount(catalogSiteDetail(sites[0]!.host).tools.filter((t) => !t.removedAt).length);
  await expect(page.locator('.sheet-tool-list')).toHaveCount(0);
});

test('másodlagos és státuszszöveg: legalább 4,5:1 kontraszt', async ({ page }) => {
  await page.goto('/');
  const ratios = await page.evaluate(() => {
    const luminance = (css: string) => css.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(n => {
      n /= 255; return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4;
    }).reduce((sum, n, i) => sum + n * [.2126, .7152, .0722][i]!, 0);
    const bg = luminance(getComputedStyle(document.body).backgroundColor);
    const ratios = ['.site-domain', '.site-platform', '.site-category', '.wordmark'].map(selector => {
      const el = document.querySelector(selector);
      return el ? luminance(getComputedStyle(el).color) : 0;
    }).filter(Boolean).map(fg => (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05));
    const selected = getComputedStyle(document.querySelector('#katalogus-kategoria label:has(:checked)')!);
    const fg = luminance(selected.color), selectedBg = luminance(selected.backgroundColor);
    ratios.push((Math.max(fg, selectedBg) + .05) / (Math.min(fg, selectedBg) + .05));
    return ratios;
  });
  for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(4.5);
});

test('keresés + témakör + platform együtt, visszaállítás', async ({ page }) => {
  await page.goto('/');
  const row = page.locator('#katalogus-lista .site-row:visible');
  const site = sites.find(s => s.measured.platform.join('+') === 'shopify')!;
  await page.locator('#katalogus-kereso').fill(site.host);
  await page.locator(`#katalogus-kategoria label[data-category="${site.curated.category}"]`).click();
  await pick(page, '#katalogus-motor', 'shopify');
  await expect(row).toHaveCount(1);
  await expect(page.locator('#katalogus-talalat')).toHaveText(`1 oldal a ${huFrom(sites.length)}`);
  await pick(page, '#katalogus-motor', 'wordpress');
  await expect(row).toHaveCount(0);
  await expect(page.locator('#katalogus-nincs')).toBeVisible();
  await page.locator('#katalogus-ures-torles').click();
  await expect(row).toHaveCount(sites.length);
  await expect(page.locator('#katalogus-kategoria input[value=""]')).toBeChecked();
  await expect(page.locator('#katalogus-kereso')).toBeFocused();
});

test('valós sorrend: A–Z, Z–A, képességszám és név-holtverseny; törlés megőrzi a sorrendet', async ({ page }) => {
  await page.goto('/');
  const hosts = () => page.locator('#katalogus-lista .site-row').evaluateAll(els => els.map(el => (el as HTMLElement).dataset.host));
  const named = [...sites].sort((a, b) => collator.compare(displayName(a), displayName(b)));
  expect(await hosts()).toEqual(named.map(s => s.host));
  await page.locator('#katalogus-sorrend').selectOption('name-desc');
  // A rendezés View Transitionben fut, a következő képkockában: kivárjuk.
  await expect.poll(hosts).toEqual(named.reverse().map(s => s.host));
  await page.locator('#katalogus-sorrend').selectOption('capabilities');
  await expect.poll(hosts).toEqual([...sites].sort((a, b) => b.capabilities.length - a.capabilities.length || collator.compare(displayName(a), displayName(b))).map(s => s.host));
  await page.locator('#katalogus-kereso').fill('nincsilyen');
  await page.locator('#katalogus-torles').click();
  await expect(page.locator('#katalogus-sorrend')).toHaveValue('capabilities');
});

test('F nem veszi el a módosított vagy szerkeszthető billentyűzést; régi útvonalak élnek', async ({ page }) => {
  await page.goto('/');
  await page.locator('#katalogus-kereso').fill('f');
  await page.locator('#katalogus-sorrend').focus();
  await page.keyboard.press('f');
  await expect(page.locator('#katalogus-sorrend')).toBeFocused();
  await page.locator('.wordmark').focus();
  await page.keyboard.press('f');
  await expect(page.locator('#katalogus-kereso')).toBeFocused();
  await page.goto(`/info/${sites[0]!.host}/`);
  await expect(page.locator('h1')).toContainText(displayName(sites[0]!));
});

test('platformszűrő: egy platform, másik platform, keresés a platformnévre, visszaállítás', async ({ page }) => {
  await page.goto('/');
  const rows = page.locator('#katalogus-lista .site-row:visible');
  const count = (key: string) => sites.filter(s => s.measured.platform.join('+') === key).length;
  // Két azonos értékű opciónál a „Minden platform” kiválasztása JS nélkül egy platformra szűrne.
  const values = await page.locator('#katalogus-motor option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value));
  expect(new Set(values).size).toBe(values.length);
  await pick(page, '#katalogus-motor', 'shopify');
  await expect(rows).toHaveCount(count('shopify'));
  await pick(page, '#katalogus-motor', 'wordpress');
  await expect(rows).toHaveCount(count('wordpress'));
  for (const row of await rows.all()) expect(await row.getAttribute('data-platform')).toBe('wordpress');
  await page.locator('#katalogus-torles').click();
  // A reset View Transitionben fut, az űrlap aszinkron ürül.
  await expect.poll(() => picked(page, '#katalogus-motor')).toBe('');
  await expect(rows).toHaveCount(sites.length);
  // A keresés a platformnévre a vegyes platformú (pl. WooCommerce + WordPress) sorokat is megtalálja.
  await page.locator('#katalogus-kereso').fill('wordpress');
  await expect(rows).toHaveCount(sites.filter(s => s.measured.platform.includes('wordpress')).length);
});
