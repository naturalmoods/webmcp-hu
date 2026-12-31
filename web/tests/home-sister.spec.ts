import { test, expect } from '@playwright/test';
import { requireBuild } from './helpers';
import { mcplistBase } from '../src/lib/mcplist.ts';

requireBuild();

const TEXT = 'A Claude-hoz vagy a ChatGPT-hez kapcsolnál magyar szolgáltatást? Azt az mcplist.hu-n találod.';
// Van-e publikált testvértétel: ettől függ, hogy a mondat megjelenik-e.
const linked = mcplistBase !== '';
const sentence = (page: import('@playwright/test').Page) => page.locator('section.home-hero p', { hasText: 'Azt az mcplist.hu-n találod' });

test('a főcím alatti bevezetőben a mondat a katalógus előtt áll', async ({ page }) => {
  await page.goto('/');
  if (!linked) {
    await expect(sentence(page)).toHaveCount(0);
    return;
  }
  await expect(sentence(page)).toHaveText(TEXT);
  const before = await page.evaluate(() => {
    const p = document.querySelector('section.home-hero p.home-lede:last-of-type')!;
    return !!(p.compareDocumentPosition(document.querySelector('section.catalog')!) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(before).toBe(true);
});

test('az mcplist.hu a mondatban link, az mcplistBase címére mutat', async ({ page }) => {
  test.skip(!linked, 'nincs publikált testvértétel, nincs link');
  await page.goto('/');
  const link = sentence(page).getByRole('link', { name: 'mcplist.hu', exact: true });
  await expect(link).toHaveAttribute('href', mcplistBase);
});

test('390 pxen nincs vízszintes görgetés a főoldalon', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  // A rag nem szakadhat el a névtől a sor végén.
  if (linked) expect(await sentence(page).locator('a').evaluate((a) => {
    const suffix = document.createRange();
    suffix.selectNodeContents(a.nextSibling!);
    suffix.setEnd(a.nextSibling!, 2);
    const tops = [a, suffix].flatMap((n) => [...n.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
    return Math.max(...tops) - Math.min(...tops);
  })).toBeLessThan(10);
  const widths = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, window: window.innerWidth }));
  expect(widths.page).toBeLessThanOrEqual(widths.window);
});
