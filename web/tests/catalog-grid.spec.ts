import { test, expect } from '@playwright/test';
import { publishedSites } from '../src/lib/catalog.ts';

const sample = publishedSites()[0]!;

// Kártyarács: széles nézetben több kártya áll egy sorban, telefonon egy; a kártyák egyforma szélesek.
for (const [width, perRow] of [[1366, 3], [820, 2], [360, 1]] as const) {
  test(`kártyarács: ${width}px, ${perRow} kártya soronként`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    const rows = page.locator('.site-row:visible');
    const boxes = await rows.evaluateAll((els) => els.slice(0, 4).map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
    const first = boxes[0]!;
    expect(boxes.filter((b) => Math.abs(b.y - first.y) < 1)).toHaveLength(perRow);
    for (const b of boxes) expect(b.width).toBeCloseTo(first.width, 0);
    await page.locator('#katalogus-kereso').fill(sample.host);
    await expect(rows).toHaveCount(1);
    const filtered = await rows.first().boundingBox();
    expect(filtered!.width).toBeCloseTo(first!.width, 0);
  });
}

test('a sor teljes felülete kattintható, és hoverkor a név aláhúzódik', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto('/');
  const card = page.locator('.site-row').first();
  const href = await card.locator(':scope > a.site-link').getAttribute('href');
  const name = card.locator('h3');
  expect(await name.evaluate(el => getComputedStyle(el).textDecorationLine)).not.toContain('underline');

  await card.hover();
  await expect.poll(() => name.evaluate(el => getComputedStyle(el).textDecorationLine)).toContain('underline');

  const box = await card.boundingBox();
  await card.click({ position: { x: box!.width / 2, y: box!.height - 4 } });
  await expect(page).toHaveURL(new RegExp(`${href}$`));
});

test('hosszú webhelynév és nagyított szöveg nem lóg ki', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 900 });
  await page.goto('/');
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
    document.querySelector('.site-link h3')!.textContent = 'Árvíztűrő tükörfúrógép és különlegesen hosszú webhelynév';
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const card = page.locator('.site-row').first();
  expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('4K-n a betűméret nem nő, a lista középen, legfeljebb 1320 px széles', async ({ page }) => {
  await page.setViewportSize({ width: 3840, height: 2160 });
  await page.goto('/');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('16px');
  const card = page.locator('.site-row:visible');
  const boxes = await card.evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map(({ left, right }) => ({ left, right })));
  const left = Math.min(...boxes.map((b) => b.left));
  const right = Math.max(...boxes.map((b) => b.right));
  const width = await page.evaluate(() => document.body.getBoundingClientRect().width);
  expect(right - left).toBeLessThanOrEqual(1320);
  expect(Math.abs(left - (width - right))).toBeLessThanOrEqual(1);
});
