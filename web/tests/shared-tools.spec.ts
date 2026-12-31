import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { catalogSiteDetail, publishedSites, sharedShopifyTools, SHARED_TOOLS_PATH, toolKey } from '../src/lib/catalog';
import { schemaProps } from '../src/lib/schema';

const DIST = process.env.OUT_DIR ?? join(process.cwd(), 'dist');
const html = (path: string) => readFileSync(join(DIST, path, 'index.html'), 'utf8');
const shared = sharedShopifyTools();
const keys = new Set(shared.map(({ tool }) => toolKey(tool)));
const live = (host: string) => catalogSiteDetail(host).tools.filter((t) => !t.removedAt);
const affected = publishedSites().filter((s) => live(s.host).some((t) => keys.has(toolKey(t))));

test('a közös eszköz részletei csak a közös oldalon vannak, a neve az adatlapon marad', () => {
  test.skip(shared.length === 0, 'nincs közös eszköz');
  expect(html(SHARED_TOOLS_PATH).match(/<h2 id=/g)).toHaveLength(shared.length);
  for (const site of publishedSites()) {
    const page = html(`info/${site.host}`);
    const tools = live(site.host);
    for (const t of tools) expect(page, `${site.host}: ${t.name}`).toContain(`>${t.name}</`);
    // Saját eszköz: kártya, leírás és eszközlap. Közös eszköz: csak link.
    const own = tools.filter((t) => !keys.has(toolKey(t)));
    expect(page.match(/<dialog /g) ?? [], site.host).toHaveLength(own.length);
    expect(page.match(/class="er-card-desc"/g) ?? [], site.host).toHaveLength(own.filter((t) => t.description).length);
    for (const t of tools.filter((t) => keys.has(toolKey(t)))) {
      expect(page).toContain(`href="${SHARED_TOOLS_PATH}#${t.name}"`);
    }
  }
});

test('a közös oldalon minden eszköznek megvan a leírása és az összes paramétere', async ({ page }) => {
  test.skip(shared.length === 0, 'nincs közös eszköz');
  await page.goto(SHARED_TOOLS_PATH);
  // Egy szakasz: a h2-től a következő h2-ig. A DOM-ból olvasva a HTML-escape nem számít.
  const sections = await page.locator('.doc-body > h2').evaluateAll((headings) => Object.fromEntries(headings.map((h) => {
    const part: Element[] = [];
    for (let el = h.nextElementSibling; el && el.tagName !== 'H2'; el = el.nextElementSibling) part.push(el);
    const find = (selector: string) => part.flatMap((el) => [...(el.matches(selector) ? [el] : []), ...el.querySelectorAll(selector)])
      .map((el) => el.textContent);
    return [h.id, { desc: find('.er-desc'), params: find('.er-param dt > code'), empty: find('.er-empty') }];
  })));
  for (const { tool } of shared) {
    const names = schemaProps(tool.inputSchema).items.map((p) => p.name);
    expect(sections[tool.name], tool.name).toEqual({
      desc: tool.description ? [tool.description.replace(/\r\n?/g, '\n')] : [],
      params: names,
      empty: names.length ? [] : ['Nincs paramétere.'],
    });
  }
});

test('a közös oldal belső linket kap és benne van a sitemapben', () => {
  test.skip(shared.length === 0, 'nincs közös eszköz');
  const link = `href="${SHARED_TOOLS_PATH}"`;
  expect(html('mi-az-a-webmcp')).toContain(link);
  for (const site of affected) expect(html(`info/${site.host}`), site.host).toContain(link);
  expect(readFileSync(join(DIST, 'sitemap-0.xml'), 'utf8')).toContain(`https://webmcp.hu${SHARED_TOOLS_PATH}<`);
});

for (const width of [390, 1280]) {
  test(`${width}px: adatlapról billentyűvel az eszköz szakaszára lehet jutni, a cím nem kerül a fejléc alá`, async ({ page }) => {
    test.skip(shared.length === 0, 'nincs közös eszköz');
    await page.setViewportSize({ width, height: 844 });
    const site = affected[0]!;
    // Az utolsó közös eszköz: oda biztosan görgetni kell.
    const tool = live(site.host).findLast((t) => keys.has(toolKey(t)))!;
    await page.goto(`/info/${site.host}/`);
    await page.getByRole('link', { name: tool.name, exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`${SHARED_TOOLS_PATH}#${tool.name}$`));
    const heading = page.getByRole('heading', { level: 2, name: tool.name, exact: true });
    await expect(heading).toBeInViewport();
    const gap = () => heading.evaluate((h) => h.getBoundingClientRect().top - document.querySelector('.site-header')!.getBoundingClientRect().bottom);
    // A görgetés animált: megvárjuk, amíg a cím közvetlenül a fejléc alá ér (a scroll-padding és a scroll-margin együtt kb. 120px).
    await expect.poll(async () => { const g = await gap(); return g >= 0 && g <= 160; }).toBe(true);
    console.log(`${width}px: a cím ${Math.round(await gap())}px-lel a fejléc alatt`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
}
