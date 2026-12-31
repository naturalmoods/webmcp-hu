import { test, expect } from '@playwright/test';
import { requireBuild } from './helpers';
import { publishedSites } from '../src/lib/catalog.ts';
import { mcplistBase } from '../src/lib/mcplist.ts';

requireBuild();

const TEXT = 'Szolgáltatást kapcsolnál az AI asszisztensedhez? Nézd meg az mcplist.hu-n.';
const NONE = 'asdfghjklxyz';
// Van-e publikált testvértétel: ettől függ, hogy a mondat megjelenik-e.
const linked = mcplistBase !== '';
const sampleHost = [...publishedSites().map((s) => s.host)].sort()[0]!;

test('nulla találatnál a mondat az mcplist.hu-ra mutató linkkel jelenik meg', async ({ page }) => {
  test.skip(!linked, 'nincs publikált testvértétel, nincs mondat');
  await page.goto('/');
  await page.locator('#katalogus-kereso').fill(NONE);
  const empty = page.locator('#katalogus-nincs');
  await expect(empty).toBeVisible();
  await expect(empty).toContainText(TEXT);
  await expect(empty.getByRole('link', { name: 'mcplist.hu', exact: true })).toHaveAttribute('href', mcplistBase);
});

test('találat esetén a mondat nem látszik', async ({ page }) => {
  await page.goto('/');
  await page.locator('#katalogus-kereso').fill(sampleHost);
  await expect(page.locator('#katalogus-nincs')).toBeHidden();
});

test('a szűrőtörlés és az Ajánlj oldalt link a mondat mellett is működik', async ({ page }) => {
  await page.goto('/');
  await page.locator('#katalogus-kereso').fill(NONE);
  await page.locator('#katalogus-ures-torles').click();
  await expect(page.locator('#katalogus-kereso')).toHaveValue('');
  await expect(page.locator('#katalogus-nincs')).toBeHidden();
  await page.locator('#katalogus-kereso').fill(NONE);
  await expect(page.locator('#katalogus-nincs').getByRole('link', { name: /ajánlj/i })).toHaveAttribute('href', '/bekuldes/');
});

test('mcplistBase nélkül a mondat kimarad', async ({ page }) => {
  test.skip(linked, 'van publikált testvértétel, a mondat látszik');
  await page.goto('/');
  await page.locator('#katalogus-kereso').fill(NONE);
  await expect(page.locator('#katalogus-nincs')).toBeVisible();
  await expect(page.locator('#katalogus-nincs')).not.toContainText('Szolgáltatást kapcsolnál');
});
