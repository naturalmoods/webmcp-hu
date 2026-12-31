import { test, expect } from '@playwright/test';
import { requireBuild, collectProblems } from './helpers';
import { publishedSites } from '../src/lib/catalog.ts';

requireBuild();
const published = publishedSites();

// Determinisztikus mintavétel: a publikált kanonikus hostok közül ábécé szerint
// az első. A teszt nem hív külső oldalt, csak a repóban lévő adatot használja.
const sampleHost = [...published.map((s) => s.host)].sort()[0]!;

test.describe('a friss buildből kiszolgált oldal', () => {
  test('a főoldal betöltődik, kezeletlen hiba nélkül', async ({ page }) => {
    const problems = collectProblems(page);
    const res = await page.goto('/');
    expect(res?.status()).toBe(200);
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'hu');
    expect(problems, problems.join('\n')).toEqual([]);
  });

  for (const width of [390, 1280]) {
    test(`a fejléc görgetéskor is felül marad (${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 720 });
      await page.goto('/');
      await page.evaluate(() => window.scrollTo({ top: 800, behavior: 'instant' }));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
      await expect.poll(() => page.locator('.site-header').evaluate((el) => el.getBoundingClientRect().top)).toBe(0);
      expect(await page.evaluate(() => !!document.elementFromPoint(20, 20)?.closest('.site-header'))).toBe(true);
      await page.locator('.skip-link').focus();
      expect(await page.evaluate(() => !!document.elementFromPoint(20, 20)?.closest('.skip-link'))).toBe(true);
    });
  }

  test('a katalógus listája minden publikált katalógusbejegyzést felsorol', async ({ page }) => {
    const problems = collectProblems(page);
    const res = await page.goto('/');
    expect(res?.status()).toBe(200);
    const links = await page.locator('a[href^="/info/"]').evaluateAll((els) =>
      els.map((el) => (el as HTMLAnchorElement).getAttribute('href')!)
    );
    for (const s of published) {
      expect(links, `hiányzó link: ${s.host}`).toContain(`/info/${s.host}/`);
    }
    // Alias-hostra a lista nem hivatkozik: egy webhely egyszer szerepel.
    for (const a of published.flatMap((s) => s.aliases)) {
      expect(links, `alias-link a listán: ${a}`).not.toContain(`/info/${a}/`);
    }
    expect(problems, problems.join('\n')).toEqual([]);
  });

  test(`egy adatlap (${sampleHost}) a saját adatát mutatja`, async ({ page }) => {
    const sample = published.find((s) => s.host === sampleHost)!;
    const problems = collectProblems(page);
    const res = await page.goto(`/info/${sampleHost}`);
    expect(res?.status()).toBe(200);
    // A címsorban a megjelenítési név, a lapon a kanonikus host is szerepel.
    await expect(page.locator('h1')).toContainText(sample.curated.displayName!);
    await expect(page.locator('main')).toContainText(sampleHost);
    await expect(page.locator('main')).toContainText(sample.curated.description!);
    await expect(page.locator('main')).toContainText(sample.curated.category!);
    // A canonical a buildben záró perjeles (a sitemap is az) — a záró perjelet
    // ezért normalizáljuk, nem az egyik formát kényszerítjük ki.
    const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
    expect(canonical?.replace(/\/$/, '')).toBe(`https://webmcp.hu/info/${sampleHost}`);
    expect(problems, problems.join('\n')).toEqual([]);
  });

  test('a nem létező útvonal 404-et ad', async ({ page }) => {
    const res = await page.goto('/nincs-ilyen-oldal-xyz');
    expect(res?.status()).toBe(404);
  });
});
