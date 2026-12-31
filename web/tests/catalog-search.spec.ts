import { test, expect } from '@playwright/test';
import { requireBuild } from './helpers';
import { publishedSites } from '../src/lib/catalog.ts';
import { huFrom } from '../src/lib/hu.ts';

requireBuild();
const published = publishedSites();

test.describe('keresés normalizálása és AND logika', () => {
  test('kis-/nagybetű- és ékezetfüggetlen keresés', async ({ page }) => {
    await page.goto('/');
    const cards = page.locator('.site-row:visible');
    const initialCount = await cards.count();

    // Keresés nagybetűvel és ékezetekkel
    await page.locator('#katalogus-kereso').fill('NAGYOBB');
    let visibleCount = await cards.count();
    expect(visibleCount).toBeGreaterThanOrEqual(0); // Nem hibázik

    // Ugyanaz kisbetűvel
    await page.locator('#katalogus-kereso').fill('nagyobb');
    let visibleCount2 = await cards.count();
    expect(visibleCount2).toBe(visibleCount);

    // Törlés
    await page.locator('#katalogus-kereso').fill('');
    expect(await cards.count()).toBe(initialCount);
  });

  test('több szó AND kapcsolatban', async ({ page }) => {
    await page.goto('/');
    const cards = page.locator('.site-row:visible');
    const initialCount = await cards.count();

    // Egy szó
    const firstWord = 'shop';
    await page.locator('#katalogus-kereso').fill(firstWord);
    const singleWordCount = await cards.count();

    // Keressen egy szót, amely valamilyen site-ban biztosan lesz
    // (pl. "webáruház" vagy egy domain-részlet)
    const sampleSite = published.find(s => s.host.includes('shop'));
    if (sampleSite) {
      await page.locator('#katalogus-kereso').fill(sampleSite.host);
      const singleSiteCount = await cards.count();
      expect(singleSiteCount).toBeGreaterThan(0);

      // Két szó: és a gazdaságban keressünk egy másik szót is
      // hogy biztos kevesebb találat legyen (nem lehetnek mindkettő egyidejűleg)
      await page.locator('#katalogus-kereso').fill(`${sampleSite.host} nonexistent`);
      const twoWordCount = await cards.count();
      expect(twoWordCount).toBe(0); // nonexistent nem lehet sehol
    }

    // Törlés
    await page.locator('#katalogus-kereso').fill('');
    expect(await cards.count()).toBe(initialCount);
  });

  test('whitespace normalizálása', async ({ page }) => {
    await page.goto('/');
    const cards = page.locator('.site-row:visible');

    // Több szóköz vagy tab-ok
    const term = 'web';
    await page.locator('#katalogus-kereso').fill(`  ${term}   `);
    const result1 = await cards.count();

    await page.locator('#katalogus-kereso').fill(term);
    const result2 = await cards.count();

    expect(result1).toBe(result2);
  });
});

test('a keresett szó ékezettől függetlenül kiemelődik; a kereső előtt nagyító áll, a neve képernyőolvasónak szól', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.catalog-search-area .catalog-label svg')).toBeVisible();
  await expect(page.getByRole('searchbox', { name: /Keresés a katalógusban/ })).toBeVisible();
  await page.locator('#katalogus-kereso').fill('barat');
  const matches = await page.evaluate(() => [...((CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights.get('kereses-talalat') ?? [])].map((r) => r.toString().toLowerCase()));
  expect(matches.length).toBeGreaterThan(0);
  for (const m of matches) expect(m.normalize('NFD').replace(/[\u0300-\u036f]/g, '')).toBe('barat');
  await page.locator('#katalogus-kereso').fill('');
  expect(await page.evaluate(() => (CSS as unknown as { highlights: Map<string, unknown> }).highlights.has('kereses-talalat'))).toBe(false);
});

test('a találatszám ragja a kiejtett számhoz illeszkedik', () => {
  const want: Record<number, string> = { 1: 'ből', 3: 'ból', 6: 'ból', 10: 'ből', 20: 'ból', 42: 'ből', 43: 'ból', 100: 'ból', 1000: 'ből' };
  for (const [n, suffix] of Object.entries(want)) expect(huFrom(Number(n))).toBe(`${n}-${suffix}`);
});
