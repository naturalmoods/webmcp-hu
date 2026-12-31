import { defineConfig, devices } from '@playwright/test';

// A smoke teszt a *lebuildelt* dist-et nézi, saját statikus kiszolgálón. Külső
// webhelyet nem hív: az adat a repóban verziózott snapshotból jött a buildkor.
// A böngésző a Playwright közös cache-éből indul (~/.cache/ms-playwright); a
// prober ugyanezt a chromium-revíziót (1243) használja, így nincs újratöltés.
const PORT = Number(process.env.PREVIEW_PORT ?? 4331);

export default defineConfig({
  testDir: './tests',
  globalSetup: './tests/global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: {
    // Saját, függőség nélküli statikus kiszolgáló (tests/static-server.mjs) —
    // lásd ott, miért nem `astro preview`. Ha nincs dist, a globalSetup
    // requireBuild()-je áll meg érthető üzenettel, még a szerver előtt.
    command: `node tests/static-server.mjs`,
    url: `http://127.0.0.1:${PORT}/`,
    env: { PREVIEW_PORT: String(PORT) },
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
