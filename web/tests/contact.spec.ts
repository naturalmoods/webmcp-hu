import { test, expect } from '@playwright/test';

test.describe('kapcsolatfelvétel és ajánlás', () => {
  test('főoldali hozzáadó link látható', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.home-hero').getByRole('link', { name: /hozzáadom az oldalam/i })).toHaveAttribute('href', '/bekuldes/');
    await expect(page.locator('.catalog-suggest').getByRole('link', { name: /jelentsd be/i })).toBeVisible();
  });

  test('nulla találat után Ajánlj oldalt link jelenik meg', async ({ page }) => {
    await page.goto('/');
    await page.locator('#katalogus-kereso').fill('asdfghjklxyz');
    const emptyMsg = page.locator('#katalogus-nincs:not([hidden])');
    await expect(emptyMsg).toBeVisible();
    const link = emptyMsg.getByRole('link', { name: /ajánlj/i });
    await expect(link).toBeVisible();
  });

  test('mérés kapcsolat szakasza és e-mail cím látható', async ({ page }) => {
    await page.goto('/meres#kapcsolat');
    const section = page.locator('h2#kapcsolat');
    await expect(section).toBeVisible();
    const email = page.locator('a[href*="mailto:hello@webmcp.hu"]').first();
    await expect(email).toBeVisible();
    await expect(email).toContainText('hello@webmcp.hu');
  });
});
