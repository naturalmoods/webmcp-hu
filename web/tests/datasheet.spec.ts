import { test, expect } from '@playwright/test';
import { catalogSiteDetail, publishedSites } from '../src/lib/catalog.ts';

const published = publishedSites().filter((s) => {
  const { tools } = catalogSiteDetail(s.host);
  const live = tools.filter((t) => !t.removedAt);
  return live.length > 0;
});
const sampleSite = published[0];

test.describe('adatlap', () => {
  test('magyar képességek láthatók', async ({ page }) => {
    test.skip(!sampleSite, 'nincs oldal a katalógusban');
    await page.goto(`/info/${sampleSite!.host}/`);

    if (sampleSite!.capabilities.length > 0) {
      const firstCapability = sampleSite!.capabilities[0]!.label;
      await expect(page.locator(`text=${firstCapability}`)).toBeVisible();
    }
  });
});
