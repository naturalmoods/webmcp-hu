import { test, expect } from '@playwright/test';
import { requireBuild } from './helpers';
import { publishedSites } from '../src/lib/catalog.ts';
import { mcplistBase } from '../src/lib/mcplist.ts';

requireBuild();

const sampleHost = [...publishedSites().map((s) => s.host)].sort()[0]!;

for (const path of ['/', '/meres', `/info/${sampleHost}`, '/nincs-ilyen-oldal-xyz']) {
  test(`a lap a fejléccel kezdődik, az ugrólink az első fókuszálható elem: ${path}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);
    await expect(page.locator('nav[aria-label="Katalógusok"]')).toHaveCount(0);
    expect(await page.locator('.site-header').evaluate((el) => el.getBoundingClientRect().top)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.keyboard.press('Tab');
    await expect(page.locator('.skip-link')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('.site-header .wordmark')).toBeFocused();
  });
}

test('a mcplistBase nem üres értéke az mcplist.hu címe', () => {
  test.skip(mcplistBase === '', 'nincs publikált testvértétel, nincs mit összevetni');
  expect(mcplistBase).toBe('https://mcplist.hu');
});
