import { test, expect } from '@playwright/test';
import { catalogStats } from '../src/lib/catalog.ts';

// Az oldaltípus a keresőindex része; a téma és a képesség mindkét útvonalon külön is szűrhető.
for (const path of ['/']) {
  test(`képességre keresve csak az azt hirdető oldalak maradnak, kategóriával szűkíthető: ${path}`, async ({ page }) => {
    await page.goto(path);
    const cards = page.locator('.site-row:visible');
    const total = await cards.count();
    await page.locator('#katalogus-kereso').fill('termékkeresés');
    expect(await cards.count()).toBeGreaterThan(0);
    for (const card of await cards.all()) expect(await card.getAttribute('data-index')).toContain('termekkereses');
    await page.locator('#katalogus-kereso').fill('szolgáltatói oldal');
    expect(await cards.count()).toBeGreaterThan(0);
    await page.locator('#katalogus-kategoria label[data-category="Elektronika és számítástechnika"]').click();
    await expect(cards).toHaveCount(0);
    await expect(page.locator('#katalogus-nincs')).toBeVisible();
    await page.locator('#katalogus-torles').click();
    await expect(cards).toHaveCount(total);
    await expect(page.locator('#katalogus-kategoria input[value=""]')).toBeChecked();
  });
}

test('a kártyák billentyűzettel a belső adatlapon nyithatók meg', async ({ page }) => {
  await page.goto('/');
  const cardLink = page.locator('#katalogus-lista .site-link').first();
  const href = await cardLink.getAttribute('href');
  await cardLink.focus();
  await expect(cardLink).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`${href}$`));
});

test('témakörváltáskor a szűrők nem ugranak el a kurzor alól, kevés találatnál sem', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('html')).toHaveCSS('scrollbar-gutter', 'stable');
  const top = await page.locator('#katalogus-kategoria').evaluate((el) => el.getBoundingClientRect().y + scrollY);
  await page.evaluate((y) => scrollTo({ top: y, behavior: 'instant' }), top - 100);
  const fewest = [...catalogStats().categories].sort((a, b) => a.count - b.count)[0]!.category;
  const chip = page.locator('#katalogus-kategoria label', { hasText: fewest }).first();
  const before = (await chip.boundingBox())!.y;
  await chip.click();
  await expect(page.locator('#katalogus-talalat')).not.toHaveText(`${catalogStats().sites} oldal`);
  await page.waitForTimeout(500);
  expect(Math.abs((await chip.boundingBox())!.y - before)).toBeLessThan(2);
});
