import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';
import { nonCanonicalPaths } from './src/lib/catalog.ts';

// A nem kanonikus útvonalak (összevont hostok adatlapcímei és a /regiszter átirányítás)
// élnek és használhatók, de nem indexelhetők, és nem kerülnek a sitemapbe: ott
// csak kanonikus oldal szerepel.
const skipInSitemap = new Set(nonCanonicalPaths().flatMap((p) => [p, `${p}/`]));

export default defineConfig({
  site: 'https://webmcp.hu',
  trailingSlash: 'ignore',
  // A régi név: a prober UA-ja erre a címre mutatott, ezért élnie kell.
  // Az adatlapok helye /info/<host>; a /regiszter a régi név.
  redirects: { '/prober': '/meres', '/info': '/', '/regiszter': '/', '/regiszter/[host]': '/info/[host]' },
  // A kimenet a CI-ben és a teszt-fixture-öknél ideiglenes könyvtárba mehet.
  outDir: process.env.OUT_DIR ?? './dist',
  integrations: [
    sitemap({
      filter: (page) => {
        const path = new URL(page).pathname;
        return !skipInSitemap.has(path);
      },
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
    // A Vite ismeretlen Host-fejlécnél blokkol. A `.ts.net` engedése miatt a
    // fejlesztői és preview-szerver a Tailscale MagicDNS-nevén is megnyitható
    // (a tailnet forgalma eleve WireGuard-dal titkosított). Csak fejlesztéshez —
    // a publikált oldal statikus, nincs szervere.
    server: { allowedHosts: ['.ts.net', 'localhost'] },
    preview: { allowedHosts: ['.ts.net', 'localhost'] },
  },
  // A fejlesztői és preview-szerver minden interfészen hallgat, hogy a tailnet
  // másik gépéről is megnyitható legyen. Csak fejlesztéshez — a publikált oldal
  // statikus, nincs szervere.
  server: { host: true },
  build: { inlineStylesheets: 'auto' },
});
