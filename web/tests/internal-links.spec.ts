import { test, expect } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { requireBuild } from './helpers';
import { mcplistBase } from '../src/lib/mcplist.ts';

requireBuild();
const DIST = process.env.DIST_DIR ?? join(process.cwd(), 'dist');
const OWN = ['https://webmcp.hu', mcplistBase].filter(Boolean).map((u) => new URL(u).host);

test('a buildben nincs záró perjel nélküli belső oldallink', () => {
  const bad: string[] = [];
  let checked = 0;
  for (const file of readdirSync(DIST, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.html'))) {
    const html = readFileSync(join(DIST, file), 'utf8');
    // Az Astro átirányító lapjai az astro.config `redirects` célját viszik; azok nem oldallinkek.
    if (html.includes('http-equiv="refresh"') && html.includes('Redirecting from')) continue;
    for (const [, href] of html.matchAll(/<a\s[^>]*?(?<![-\w])href="([^"]*)"/g)) {
      const url = new URL(href!, 'https://webmcp.hu/');
      if (!OWN.includes(url.host) || href!.startsWith('#')) continue;
      checked++;
      // A kiterjesztéseket fel kell sorolni: a hostnevekben is van pont (/info/pelda.hu).
      if (!url.pathname.endsWith('/') && !/\.(png|svg|ico|json|txt|xml)$|^\/mcp$/.test(url.pathname)) bad.push(`${file}: ${href}`);
    }
  }
  expect(checked).toBeGreaterThan(0);
  expect(bad).toEqual([]);
});

test('az aktív menüpont a perjeles linkekkel is jelölve van', async ({ page }) => {
  await page.goto('/');
  for (const path of ['/mi-az-a-webmcp/', '/meres/']) {
    await page.locator(`header nav a[href="${path}"]`).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.locator('header nav a[aria-current="page"]')).toHaveAttribute('href', path);
  }
});

test('a szkript által átírt adatlaplinkek is perjelesek', async ({ page }) => {
  await page.goto('/');
  const link = page.locator('#katalogus-lista .site-row:visible .site-link').first();
  await page.locator('#katalogus-sorrend').selectOption('name-desc');
  await expect(link).toHaveAttribute('href', /^\/info\/[^/?]+\/\?catalog=/);
  await page.locator('#katalogus-sorrend').selectOption('name');
  await expect(link).toHaveAttribute('href', /^\/info\/[^/?]+\/$/);
});
