import { test, expect } from '@playwright/test';
import { requireBuild, collectProblems } from './helpers';
import { huFrom } from '../src/lib/hu.ts';
import { publishedSites, catalogStats, displayName } from '../src/lib/catalog.ts';

// A katalógus felülete a főoldalon.
requireBuild();
const published = publishedSites();
const stats = catalogStats();
const ENTRY = ['/'];

for (const path of ENTRY) {
  test.describe(`katalógus a(z) ${path} útvonalon`, () => {
    test('feliratozott kereső, kategóriaszűrő és találatszám', async ({ page }) => {
      const problems = collectProblems(page);
      await page.goto(path);

      // A kereső felirata LÁTHATÓ, nem csak placeholder.
      const label = page.locator('label[for="katalogus-kereso"]');
      await expect(label).toBeVisible();
      await expect(label).toHaveText(/Keresés a katalógusban/);
      // Témakör-pillek, platform-legördülő és rendezés látszik.
      await expect(page.locator('#katalogus-kategoria')).toBeVisible();
      await expect(page.locator('#katalogus-kategoria label')).toHaveCount(stats.categories.length + 1);
      await expect(page.locator('#katalogus-motor')).toBeVisible();
      // Külön képességszűrő nincs: a képesség nevére a kereső talál.
      await expect(page.locator('#katalogus-kepesseg')).toHaveCount(0);
      await expect(page.locator('#katalogus-sorrend')).toBeVisible();

      await expect(page.locator('#katalogus-talalat')).toHaveText(`${stats.sites} oldal`);
      await expect(page.locator('#katalogus-lista .site-row')).toHaveCount(stats.sites);
      expect(problems, problems.join('\n')).toEqual([]);
    });

    test('a találat neve és leírása látszik; domainre, kategóriára, képességre kereshető', async ({ page }) => {
      await page.goto(path);
      const sample = published[0]!;
      const row = page.locator(`#katalogus-lista .site-row[data-host="${sample.host}"]`);
      await expect(row).toBeVisible();
      await expect(row).toContainText(displayName(sample));
      await expect(row).toContainText(sample.curated.description!);
      for (const q of [sample.host, sample.curated.category!, sample.capabilities[0]!.label]) {
        await page.locator('#katalogus-kereso').fill(q);
        await expect(row, `keresés: ${q}`).toBeVisible();
      }
      await page.locator('#katalogus-kereso').fill('');
      // A teljes kártya egyetlen belső adatlap-link; külső link csak az adatlapon van.
      const cardLink = row.locator(':scope > a.site-link');
      await expect(cardLink).toHaveCount(1);
      await expect(cardLink).toHaveAttribute('href', `/info/${sample.host}/`);
      await expect(row.locator(`a[href="${sample.measured.url}"]`)).toHaveCount(0);
    });

    test('a keresés és a kategóriaszűrő együtt működik', async ({ page }) => {
      await page.goto(path);
      const rows = page.locator('#katalogus-lista .site-row:visible');
      const category = stats.categories[0]!;

      await page.locator(`#katalogus-kategoria label[data-category="${category.category}"]`).click();
      await expect(rows).toHaveCount(category.count);
      await expect(page.locator('#katalogus-talalat')).toHaveText(
        `${category.count} oldal a ${huFrom(stats.sites)}`
      );

      // Szűkítés kereséssel a kategórián belül.
      const inCategory = published.filter((s) => s.curated.category === category.category);
      await page.locator('#katalogus-kereso').fill(inCategory[0]!.host);
      await expect(rows).toHaveCount(1);

      // Törlés visszaállít mindent.
      await page.locator('#katalogus-torles').click();
      await expect(rows).toHaveCount(stats.sites);
      await expect(page.locator('#katalogus-kereso')).toHaveValue('');
    });

    test('a semleges alapsorrend a megjelenítési név szerinti', async ({ page }) => {
      await page.goto(path);
      const hosts = await page
        .locator('#katalogus-lista .site-row')
        .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.host!));
      expect(hosts).toEqual(published.map((s) => s.host));
    });

    test('a felismert platform látható, implementációs markerek nincsenek a listában', async ({ page }) => {
      await page.goto(path);
      const text = (await page.locator('main').innerText()).toLowerCase();
      // A leggyakoribb platform (Shopify) a platformszűrőben szerepel, a többi a sorban is.
      await expect(page.locator('#katalogus-motor option[value="shopify"]')).toHaveText(/^Shopify \(\d+\)$/);
      await expect(page.locator('.catalog-base-note')).toHaveCount(0);
      await expect(page.locator('.site-platform').first()).toHaveText('WordPress');
      for (const needle of ['modelcontext', 'platform-adapter', 'registertool']) {
        expect(text, `technikai motoradat a listában: ${needle}`).not.toContain(needle);
      }
    });

    test('billentyűzettel bejárható, látható fókusszal', async ({ page }) => {
      await page.goto(path);
      await page.locator('#katalogus-kereso').focus();
      // A fókuszkeretet a mezőt és a feliratot együtt fogó doboz rajzolja.
      const focusVisible = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        return { id: el.id, matches: el.matches(':focus-visible'), outline: getComputedStyle(el.closest('.catalog-search-area')!).outlineStyle };
      });
      expect(focusVisible.id).toBe('katalogus-kereso');
      expect(focusVisible.outline).not.toBe('none');

      // A keresősorban a rendezés következik, utána a témakör natív rádiócsoport: Tab a kijelöltre visz, a nyíl választ.
      await page.keyboard.press('Tab');
      await expect(page.locator('#katalogus-sorrend')).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(page.locator('#katalogus-kategoria input').first()).toBeFocused();
      expect(await page.locator('#katalogus-kategoria label').first().evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none');
      await page.keyboard.press('ArrowRight');
      await expect(page.locator('#katalogus-kategoria input').nth(1)).toBeFocused();
      await expect(page.locator('#katalogus-kategoria input').nth(1)).toBeChecked();
      await expect(page.locator('#katalogus-lista .site-row:visible')).toHaveCount(
        stats.categories[0]!.count
      );
    });

    test('az F gyorsbillentyű a keresőre fókuszál', async ({ page }) => {
      await page.goto(path);
      await page.locator('body').press('f');
      await expect(page.locator('#katalogus-kereso')).toBeFocused();
    });

    test('a címsorhierarchia nem lép szintet át', async ({ page }) => {
      await page.goto(path);
      const levels = await page
        .locator('main h1, main h2, main h3, main h4')
        .evaluateAll((els) => els.map((el) => Number(el.tagName[1])));
      expect(levels[0], 'az első címsor h1').toBe(1);
      expect(levels.filter((l) => l === 1)).toHaveLength(1);
      for (let i = 1; i < levels.length; i++) {
        expect(levels[i]! - levels[i - 1]!, `szintlépés: h${levels[i - 1]} → h${levels[i]}`).toBeLessThanOrEqual(1);
      }
    });
  });
}

test.describe('JavaScript nélkül', () => {
  test.use({ javaScriptEnabled: false });

  test('a teljes lista olvasható és a linkek működnek', async ({ page }) => {
    // JavaScript nélkül a Playwrightban néha beragad az oldalváltási animáció, és elfogja a kattintást.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.locator('#katalogus-lista .site-row')).toHaveCount(stats.sites);
    // A noscript tájékoztat, mi igényel JavaScriptet. A tartalmát
    // vizsgáljuk, nem a láthatóságát: a Playwright kikapcsolt JavaScript mellett is
    // futtat szkriptet a saját világában, ezért a böngésző a <noscript>-ot
    // rejtettnek tekinti — igazi, JavaScript nélküli böngészőben megjelenik.
    expect(await page.locator('noscript').innerHTML()).toContain('a szöveges kereséshez és a rendezéshez JavaScript kell');

    // Navigáció egy adatlapra, majd vissza a katalógusba — kattintással.
    const sample = published[0]!;
    await page.locator(`#katalogus-lista a[href="/info/${sample.host}/"]`).first().click();
    await expect(page).toHaveURL(new RegExp(`/info/${sample.host.replace(/\./g, '\\.')}/$`));
    await expect(page.locator('h1')).toContainText(displayName(sample));
    await page.locator('a.back').click();
    await expect(page.locator('#katalogus-lista .site-row')).toHaveCount(stats.sites);
  });

  test('a témakör- és platformszűrő CSS-ből (:has) működik', async ({ page }) => {
    await page.goto('/');
    const rows = page.locator('#katalogus-lista .site-row:visible');
    const category = stats.categories[0]!;
    await page.locator(`#katalogus-kategoria label[data-category="${category.category}"]`).click();
    await expect(rows).toHaveCount(category.count);
    await expect(page.locator('#katalogus-torles')).toBeVisible();
    // A keresés és a rendezés JavaScript nélkül nem működne, ezért nem is látszik.
    await expect(page.locator('#katalogus-kereso')).toBeHidden();
    await expect(page.locator('#katalogus-sorrend')).toBeHidden();
    await page.locator('#katalogus-torles').click();
    await expect(rows).toHaveCount(stats.sites);
    await expect(page.locator('#katalogus-torles')).toBeHidden();
    await page.locator('#katalogus-motor').selectOption('wordpress');
    await expect(rows).toHaveCount(published.filter((s) => s.measured.platform.join('+') === 'wordpress').length);
  });

  test('mobilnézetben sincs vízszintes oldaloverflow', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    for (const path of [...ENTRY, `/info/${published[0]!.host}`]) {
      await page.goto(path);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow, `oldaloverflow a(z) ${path} útvonalon`).toBeLessThanOrEqual(0);
    }
  });
});

test.describe('mobilnézet', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('a kereső és kategória elérhetők, szűrök dolgoznak', async ({ page }) => {
    await page.goto('/');
    const search = await page.locator('#katalogus-kereso').isVisible();
    const summary = page.locator('#katalogus-temakorok summary');
    expect(search).toBe(true);
    await expect(summary).toBeVisible();
    await summary.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#katalogus-kategoria')).toBeVisible();
    // Szűrés tesztelése: kategóriaszűrés működik-e
    await page.locator('#katalogus-kategoria label[data-category="Elektronika és számítástechnika"]').click();
    const filtered = await page.locator('#katalogus-lista .site-row:visible').count();
    expect(filtered).toBeGreaterThan(0);
  });

  test('nincs táblázat a katalógusban, és nincs vízszintes görgetés', async ({ page }) => {
    await page.goto('/');
    // Széles technikai táblázat helyett lista.
    await expect(page.locator('#katalogus-lista')).toHaveJSProperty('tagName', 'UL');
    expect(await page.locator('main table').count()).toBe(0);
    // A vizuálisan elrejtett (sr-only) elemek szándékosan 1px szélesek, ezért
    // csak a tényleges tartalomtartókat vizsgáljuk.
    const scrollers = await page.evaluate(() =>
      [...document.querySelectorAll('main *')]
        .filter((el) => el.clientWidth > 40 && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'hidden')
        .map((el) => `${el.tagName}.${String(el.className).slice(0, 40)}`)
    );
    expect(scrollers, `vízszintesen görgethető elem: ${scrollers.join(', ')}`).toEqual([]);
  });

  test('a vezérlők nem lógnak egymásra', async ({ page }) => {
    await page.goto('/');
    const boxes = await page.evaluate(() =>
      ['katalogus-kereso', 'katalogus-temakorok', 'katalogus-talalat'].map((id) => {
        const r = document.getElementById(id)!.getBoundingClientRect();
        return { id, top: r.top, bottom: r.bottom };
      })
    );
    for (let i = 1; i < boxes.length; i++) {
      expect(boxes[i]!.top, `${boxes[i - 1]!.id} és ${boxes[i]!.id} átfed`).toBeGreaterThanOrEqual(boxes[i - 1]!.bottom - 1);
    }
  });
});
