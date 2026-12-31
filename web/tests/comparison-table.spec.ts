import { test, expect } from '@playwright/test';
import { requireBuild } from './helpers';
import { mcplistBase } from '../src/lib/mcplist.ts';

requireBuild();

const PAGE = '/mi-az-a-webmcp/';
const TABLE = '#mcp ~ table';
const ROWS = [
  ['Mit találsz itt?', 'Weboldalak, amelyeket az AI ügynök a böngésződben használ', 'Szolgáltatások, amelyeket az AI asszisztensedhez kapcsolsz'],
  ['Mikor működik?', 'Amíg nyitva az oldal', 'Nyitott weboldal nélkül is'],
  ['Mi a teendőd?', 'Megnyitod az oldalt', 'Egyszer beállítod a kapcsolatot'],
  ['Példa', 'Termékkeresés, kosárba tétel', 'Számlázás, CRM, időpontfoglalás'],
];
// Van-e publikált testvértétel: ettől függ, hogy az oszlopfejléc link-e.
const linked = mcplistBase !== '';

test('a táblázat valódi table a #mcp szakasz után, sor- és oszlopfejlécekkel, a sarokcella üres', async ({ page }) => {
  await page.goto(PAGE);
  const table = page.locator(TABLE);
  await expect(table).toHaveCount(1);
  await expect(page.locator('#mcp')).toHaveCount(1);
  expect(await table.evaluate((el) => {
    let prev = el.previousElementSibling;
    while (prev && prev.tagName !== 'H2') prev = prev.previousElementSibling;
    return prev?.id;
  })).toBe('mcp');
  await expect(table.locator('thead th[scope="col"]')).toHaveCount(3);
  await expect(table.locator('thead th').first()).toHaveText('');
  await expect(table.locator('thead th').nth(1)).toHaveText('webmcp.hu');
  await expect(table.locator('tbody th[scope="row"]')).toHaveCount(ROWS.length);
  const rows = await table.locator('tbody tr').evaluateAll((trs) =>
    trs.map((tr) => [...tr.children].map((c) => c.textContent?.trim())));
  expect(rows).toEqual(ROWS);
});

test('az mcplist.hu oszlopfejléc az mcplistBase címére mutat, üres mcplistBase mellett sima szöveg', async ({ page }) => {
  await page.goto(PAGE);
  const header = page.locator(TABLE).locator('thead th').nth(2);
  await expect(header).toHaveText('mcplist.hu');
  if (linked) {
    await expect(header.getByRole('link', { name: 'mcplist.hu', exact: true })).toHaveAttribute('href', mcplistBase);
  } else {
    await expect(header.locator('a')).toHaveCount(0);
  }
});

test('a tartalomjegyzék #mcp linkje a táblázatos szakaszhoz görget', async ({ page }) => {
  await page.goto(PAGE);
  await page.locator('.doc-toc a[href="#mcp"]').click();
  await expect(page).toHaveURL(/#mcp$/);
  await expect.poll(() => page.locator('#mcp').evaluate((el) => el.getBoundingClientRect().top)).toBeLessThan(200);
});

for (const width of [320, 390]) {
  test(`${width} pxen a táblázat minden cellája a képernyőn belül marad`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(PAGE);
    // Az oldal overflow-x: clip miatt a kilógás nem látszik a scrollWidth-ben, ezért a cellák szélét mérjük.
    const { limit, cells } = await page.locator(TABLE).evaluate((table) => ({
      limit: table.parentElement!.getBoundingClientRect().right,
      cells: [...table.querySelectorAll('th, td')].map((el) => ({
        text: el.textContent!.trim(), right: el.getBoundingClientRect().right,
        overflows: el.scrollWidth > el.clientWidth, size: parseFloat(getComputedStyle(el).fontSize),
      })),
    }));
    expect(limit).toBeLessThanOrEqual(width);
    for (const cell of cells) {
      expect(cell.right, `kilóg a táblázat: ${cell.text}`).toBeLessThanOrEqual(limit + 0.5);
      expect(cell.overflows, `kilóg a cella: ${cell.text}`).toBe(false);
      expect(cell.size, `kicsi a szöveg: ${cell.text}`).toBeGreaterThanOrEqual(13);
    }
  });
}
