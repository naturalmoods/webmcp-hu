import { test, expect } from '@playwright/test';
import { requireBuild } from './helpers';

requireBuild();

test('a webfontok késői betöltése nem mozdítja el a főoldalt', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // A betűket visszatartjuk, amíg az oldal a helyettesítő betűkkel ki nem rajzolódott.
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/*.woff2', async (route) => { await held; await route.continue(); });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const paint = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 100))));
  await paint();
  await page.evaluate(() => {
    const w = window as unknown as { cls: number };
    w.cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.cls += (e as unknown as { value: number }).value;
    }).observe({ type: 'layout-shift' });
  });
  release();
  await page.waitForFunction(() => [...document.fonts].some((f) => f.family.includes('Geist Variable') && f.status === 'loaded'));
  await page.evaluate(() => document.fonts.ready);
  await paint();
  expect(await page.evaluate(() => (window as unknown as { cls: number }).cls)).toBeLessThanOrEqual(0.02);
});

// A külső szkriptek nélkül is zárva: a bezárás nem várhat a modulszkriptre, különben látható ugrás.
test('telefonon a témakörök már az első kirajzoláskor zárva vannak', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/*.js', (route) => route.abort());
  await page.goto('/');
  await expect(page.locator('#katalogus-temakorok')).not.toHaveAttribute('open');
  // A betöltéskori bezárás nem animálódhat.
  expect(await page.locator('#katalogus-temakorok').evaluate((el) => getComputedStyle(el, '::details-content').transitionDuration)).toBe('0s');
});

test('a logófal a logók megérkezése előtt is a végleges magasságú', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/*.{png,jpg,webp,svg,ico}', (route) => route.abort());
  await page.goto('/');
  expect((await page.locator('.logo-tile').first().boundingBox())?.height).toBeCloseTo(48, 0);
});
