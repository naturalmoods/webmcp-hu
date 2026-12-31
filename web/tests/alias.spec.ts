import { test, expect } from '@playwright/test';
import { requireBuild, collectProblems, sitemapLocs } from './helpers';
import { publishedSites, catalogStats } from '../src/lib/catalog.ts';

// Az éles adaton: a deduplikáció után a régi adatlapcímek élnek, a sitemap
// egyedi és csak kanonikus, és a kint mutatott számok a listával egyeznek.
requireBuild();
const published = publishedSites();
const stats = catalogStats();
const merged = published.filter((s) => s.aliases.length > 0);

test('van legalább egy összevont bejegyzés, amin a viselkedés vizsgálható', () => {
  expect(merged.length).toBeGreaterThan(0);
});

for (const site of merged) {
  for (const alias of site.aliases) {
    // A HTML-t kérésszinten vizsgáljuk: a meta refresh a böngészőben azonnal
    // továbbvisz, tehát a lap tartalmát ott már nem lehet versenymentesen olvasni.
    test(`a régi URL él, és a kanonikusra irányít: ${alias} → ${site.host}`, async ({ request }) => {
      const res = await request.get(`/info/${alias}`);
      expect(res.status()).toBe(200);
      const html = await res.text();
      const canonical = `/info/${site.host}/`;

      expect(html, 'canonical').toContain(`<link rel="canonical" href="https://webmcp.hu${canonical}"`);
      expect(html, 'noindex').toMatch(/name="robots" content="noindex/);
      expect(html, 'meta refresh').toContain(`http-equiv="refresh" content="0; url=${canonical}"`);
      // JavaScript és refresh nélkül is legyen kattintható út a kanonikusra.
      expect(html, 'látható link').toContain(`href="${canonical}"`);
    });

    test(`a régi URL böngészőben a kanonikus adatlapon landol: ${alias}`, async ({ page }) => {
      const problems = collectProblems(page);
      await page.goto(`/info/${alias}`);
      await page.waitForURL(`**/info/${site.host}/`);
      await expect(page.locator('h1')).toBeVisible();
      expect(problems, problems.join('\n')).toEqual([]);
    });
  }

  test(`az összevont adatlapon látszik az összevonás alapja: ${site.host}`, async ({ page }) => {
    await page.goto(`/info/${site.host}`);
    await expect(page.getByText('Az összevonás alapja').first()).toBeVisible();
  });
}

test('a sitemap egyedi, és nincs benne alias-URL', () => {
  const locs = sitemapLocs();
  expect(new Set(locs).size).toBe(locs.length);
  for (const s of published) {
    expect(locs, `hiányzó sitemap-URL: ${s.host}`).toContain(`https://webmcp.hu/info/${s.host}/`);
  }
  for (const a of published.flatMap((s) => s.aliases)) {
    expect(
      locs.filter((l) => l.includes(`/info/${a}/`)),
      `alias a sitemapben: ${a}`
    ).toEqual([]);
  }
});

test('a kint mutatott darabszám a lista hosszával egyezik', async ({ page }) => {
  for (const path of ['/']) {
    await page.goto(path);
    const rows = await page.locator('#katalogus-lista .site-row').count();
    expect(rows, `sorok száma a(z) ${path} útvonalon`).toBe(stats.sites);
    await expect(page.locator('main')).toContainText(String(stats.sites));
  }
});

test('deduplikált számok: oldalszám a főoldalon, tool-összeg a magyarázó oldalon', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#katalogus-talalat')).toHaveText(`${stats.sites} oldal`);
  await page.goto('/mi-az-a-webmcp');
  await expect(page.locator('main')).toContainText(String(stats.tools));
});
