import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

const DIST = process.env.DIST_DIR ?? join(process.cwd(), 'dist');
const SNAP = process.env.SNAPSHOT_DIR ?? join(process.cwd(), '..', 'snapshot');

/** Előfeltétel-ellenőrzés érthető hibaüzenettel: a smoke teszt buildet néz, nem forrást. */
export function requireBuild(): void {
  if (!existsSync(join(DIST, 'index.html'))) {
    throw new Error(
      `Nincs build a(z) ${DIST} könyvtárban. Futtasd előbb: npm run build ` +
      `(vagy a teljes kaput: npm run gate).`
    );
  }
}

export type SnapshotIndex = {
  version: number;
  generatedAt: string;
  stats: { live: number; tools: { live: number } };
  sites: { host: string; kind: string | null; toolCount: number }[];
};

/** A buildhez használt, repóban verziózott snapshot — a teszt fix, helyi adata. */
export function snapshotIndex(): SnapshotIndex {
  return JSON.parse(readFileSync(join(SNAP, 'index.json'), 'utf8')) as SnapshotIndex;
}

/** A dist sitemapjének `<loc>` elemei. */
export function sitemapLocs(): string[] {
  const xml = readFileSync(join(DIST, 'sitemap-0.xml'), 'utf8');
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);
}

/**
 * A böngésző hibacsatornái. A favicon.ico-t szándékosan kihagyjuk: nincs ikon a
 * public/-ban, ez ismert és nem funkcionális hiányosság (SEO-szakasz tétele).
 */
export function collectProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(`console.error: ${msg.text()}`);
  });
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
  page.on('requestfailed', (req) => {
    if (req.url().includes('/favicon.ico')) return;
    problems.push(`requestfailed: ${req.url()} — ${req.failure()?.errorText}`);
  });
  page.on('response', (res) => {
    if (res.status() < 400) return;
    if (res.url().includes('/favicon.ico')) return;
    problems.push(`HTTP ${res.status()}: ${res.url()}`);
  });
  return problems;
}

/** Szűrőérték kiválasztása: rádiócsoportban (témakör) a pill, legördülőben (platform) az opció. */
export async function pick(page: Page, group: string, value: string): Promise<void> {
  const control = page.locator(group);
  if (await control.evaluate((el) => el instanceof HTMLSelectElement)) await control.selectOption(value);
  else await page.locator(`${group} label:has(input[value="${value}"])`).click();
}

/** A szűrő kijelölt értéke (rádiócsoport vagy legördülő). */
export async function picked(page: Page, group: string): Promise<string> {
  const control = page.locator(group);
  if (await control.evaluate((el) => el instanceof HTMLSelectElement)) return control.inputValue();
  return page.locator(`${group} input:checked`).evaluate((el) => (el as HTMLInputElement).value);
}
