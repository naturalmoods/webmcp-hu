import { test, expect } from '@playwright/test';
import { picked } from './helpers';
import { publishedSites, catalogSiteDetail, sharedShopifyTools, toolKey } from '../src/lib/catalog';

const sites = publishedSites();
const site = sites[0]!;
const shared = new Set(sharedShopifyTools().map(({ tool }) => toolKey(tool)));
// Eszközlapja csak a saját (nem közös) eszköznek van.
const ownTool = (host: string) => catalogSiteDetail(host).tools.find((t) => !t.removedAt && !shared.has(toolKey(t))
  && t.description && Object.keys((t.inputSchema as { properties?: object } | null)?.properties ?? {}).length);
const ownSite = sites.find((s) => ownTool(s.host))!;
const state = new URLSearchParams({
  q: site.host, category: site.curated.category!, motor: site.measured.platform.join('+'), sort: 'platform',
});

test('a látható leírás és magyar képességek a technikai nevek helyére kerültek', async ({ page }) => {
  await page.goto('/');
  const row = page.locator('.site-row').first();
  await expect(row.locator('.site-description')).toHaveText(site.curated.description!);
  expect(await row.locator('.site-description').evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThan(10);
  // Alapcsomagos sornál a képességek képernyőolvasónak szólnak, látható listaként nem ismétlődnek.
  for (const cap of site.capabilities.slice(0, 3)) await expect(row.locator('.site-summary')).toContainText(cap.label);
  await expect(page.locator('#katalogus-lista code')).toHaveCount(0);
});

for (const width of [320, 360]) {
  test(`mobil ${width}px: az első találat neve látszik, a platformszűrő és a rendezés látszik`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);
    // A bevezető miatt a teljes első sor már nem fér el; a lista eleje igen.
    const name = (await page.locator('.site-row .site-name').first().boundingBox())!;
    expect(name.y + name.height).toBeLessThanOrEqual(740);
    await expect(page.locator('#katalogus-motor')).toBeVisible();
    await expect(page.locator('#katalogus-sorrend')).toBeVisible();
  });
}

test('megosztott URL, újratöltés és adatlapról visszatérés megőrzi mind a négy vezérlőt', async ({ page }) => {
  await page.goto(`/?${state}`);
  await page.reload();
  await expect(page.locator('.site-row:visible')).toHaveCount(1);
  const catalogUrl = page.url();
  await page.locator('.site-row:visible .site-link').click();
  await expect(page.locator('.sheet-facts')).toContainText('Regisztráció észlelve');
  await expect(page.locator('a.back')).toHaveAttribute('href', `/?${state}`);
  await page.locator('a.back').click();
  await expect(page).toHaveURL(catalogUrl);
  await expect(page.locator('#katalogus-kereso')).toHaveValue(site.host);
  await expect(page.locator('#katalogus-kategoria label:has(:checked)')).toHaveAttribute('data-category', site.curated.category!);
  expect(await picked(page, '#katalogus-motor')).toBe(state.get('motor'));
  await expect(page.locator('#katalogus-sorrend')).toHaveValue('platform');
  await expect(page.locator('.site-row:visible')).toHaveCount(1);
  await expect(page.locator('.platform-group:not([hidden])')).toHaveCount(1);
  await page.locator('#katalogus-torles').click();
  await expect(page.locator('.site-row:visible')).toHaveCount(sites.length);
  expect(new URL(page.url()).search).toBe('?sort=platform');
  await expect(page.locator('#katalogus-kereso')).toBeFocused();
});

test('a böngésző vissza gombja is a szűrt listára visz', async ({ page }) => {
  await page.goto('/');
  await page.locator('#katalogus-kereso').fill(site.host);
  await page.locator('#katalogus-sorrend').selectOption('name-desc');
  await page.locator('.site-row:visible .site-link').click();
  await page.goBack();
  await expect(page.locator('#katalogus-kereso')).toHaveValue(site.host);
  await expect(page.locator('#katalogus-sorrend')).toHaveValue('name-desc');
  await expect(page.locator('.site-row:visible')).toHaveCount(1);
});

test('ismeretlen szűrőértékek helyett az alapértékeket használja', async ({ page }) => {
  await page.goto('/?category=unknown&motor=unknown&capability=unknown&sort=unknown');
  await expect(page.locator('.site-row:visible')).toHaveCount(sites.length);
  await expect(page.locator('#katalogus-kategoria label:has(:checked)')).toHaveAttribute('data-category', '');
  expect(await picked(page, '#katalogus-motor')).toBe('');
  await expect(page.locator('#katalogus-sorrend')).toHaveValue('name');
  expect(new URL(page.url()).search).toBe('');
});

for (const catalog of ['https://external.example/', '//external.example/', '/meres', 'javascript:alert(1)']) {
  test(`a visszalink nem fogad el idegen vagy nem katalógus címet: ${catalog}`, async ({ page }) => {
    await page.goto(`/info/${site.host}?${new URLSearchParams({ catalog })}`);
    await expect(page.locator('a.back')).toHaveAttribute('href', '/');
  });
}

test('a felugró először a paramétereket mutatja, görgetéskor is bezárható', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`/info/${ownSite.host}`);
  const tool = ownTool(ownSite.host)!;
  const button = page.getByRole('button', { name: tool.name, exact: true });
  await button.click();
  const popover = page.locator('dialog[open]');
  await expect(page.locator('dialog:modal')).toHaveCount(1);
  await expect(popover.locator('h3')).toBeFocused();
  await expect(popover.locator('.er-param').first()).toBeInViewport();
  await popover.locator('.er-desc').evaluate(el => el.textContent = 'Hosszú eszközleírás. '.repeat(300));
  await popover.evaluate(el => el.scrollTop = el.scrollHeight);
  await expect(popover.getByRole('button', { name: 'Bezárás' })).toBeInViewport();
  await popover.getByRole('button', { name: 'Bezárás' }).click();
  await expect(popover).toHaveCount(0);
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(popover).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
});

test('az eszközkártya bárhol kattintva megnyitja az eszközlapot', async ({ page }) => {
  await page.goto(`/info/${ownSite.host}`);
  const card = page.locator('.er-card:has(button)').first();
  const box = (await card.boundingBox())!;
  await page.mouse.click(box.x + box.width - 8, box.y + box.height - 8);
  await expect(page.locator('dialog:modal')).toHaveCount(1);
});

test('platformnézet: görgetéskor a ragadós csoportcímek nem fedik egymást, és a TOC aria-current="location"', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/?sort=platform');
  await page.evaluate(() => window.scrollTo(0, 1500));
  await page.waitForTimeout(100);
  const rects = await page.locator('.platform-group:visible').evaluateAll((els) =>
    els.map((el) => ({ top: Math.round(el.getBoundingClientRect().top), bottom: Math.round(el.getBoundingClientRect().bottom) }))
  );
  for (let i = 1; i < rects.length; i++) {
    expect(rects[i]!.top).toBeGreaterThanOrEqual(rects[i - 1]!.bottom - 1);
  }
  await page.goto('/mi-az-a-webmcp/');
  await expect(page.locator('.doc-toc a[aria-current="location"]')).toHaveCount(1);
  await expect(page.locator('main')).toContainText('https://webmcp.hu/mcp');
  await expect(page.locator('.doc .copy-code')).toHaveCount(1);
});

test('adatlap: külső link új lapon nyílik, beágyazott és enum paraméterek is látszanak', async ({ page }) => {
  await page.goto('/info/kombuchanna.hu/');
  const openLink = page.locator('a.sheet-open');
  await expect(openLink).toHaveAttribute('target', '_blank');
  const rel = (await openLink.getAttribute('rel')) ?? '';
  expect(rel).toContain('noopener');
  expect(rel).toContain('noreferrer');
  await page.getByRole('button', { name: 'prepare_inquiry', exact: true }).click();
  await expect(page.locator('dialog[open] .er-enum').first()).toContainText('Rendelés');
  await page.keyboard.press('Escape');

  // A beágyazott paraméter a közös kosáreszközé, ezért a közös oldalon látszik.
  await page.goto('/shopify-webmcp-eszkozok/');
  await expect(page.locator('.er-param code', { hasText: 'cart.line_items[].quantity' }).first()).toBeVisible();
});

test('mobil: témakör választás után a témakör-lenyíló bezárul', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  const details = page.locator('#katalogus-temakorok');
  await expect(details).not.toHaveAttribute('open', '');
  await details.locator('summary').click();
  await expect(details).toHaveAttribute('open', '');
  await page.locator('#katalogus-kategoria label[data-category]').nth(1).click();
  await expect(details).not.toHaveAttribute('open', '');
});
