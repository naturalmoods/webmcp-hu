// A megosztási kép (og.png) és az ikonok (favicon-32.png, apple-touch-icon.png)
// előállítása a public/ mappába. Kézzel futtatandó, ha a sablon változik:
//   node scripts/brand-images.mjs
// Az eredményt commitoljuk; a build nem futtatja.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('..', import.meta.url));
const fontDir = `${root}node_modules/@fontsource-variable/geist/files`;
const faces = ['latin', 'latin-ext']
  .map((sub) => {
    const data = readFileSync(`${fontDir}/geist-${sub}-wght-normal.woff2`).toString('base64');
    return `@font-face{font-family:Geist;font-weight:100 900;src:url(data:font/woff2;base64,${data}) format("woff2")}`;
  })
  .join('');

const html = `<!doctype html><meta charset="utf-8"><style>${faces}
body{margin:0;font-family:Geist;color:#111}
.og{width:1200px;height:630px;box-sizing:border-box;padding:88px 96px;display:flex;flex-direction:column;justify-content:space-between;border-bottom:12px solid #1d4ed8;background:#fafafa}
.og h1{margin:0;font-size:88px;font-weight:500;letter-spacing:-.035em;line-height:1.05}
.og p{margin:32px 0 0;max-width:22em;font-size:36px;line-height:1.3;color:#555}
.og .foot{font-size:36px;font-weight:600;letter-spacing:-.04em}
.ic{width:var(--s);height:var(--s);border-radius:var(--r);background:#111;display:grid;place-items:center;color:#fff;font-weight:600;font-size:calc(var(--s)*.72);letter-spacing:-.06em;line-height:1}
.ic i{font-style:normal;color:#3b82f6}
</style>
<div class="og"><div><h1>Magyar<br>WebMCP katalógus</h1><p>Weboldalak, amelyek eszközöket kínálnak az AI ügynököknek.</p></div><div class="foot">webmcp.hu</div></div>
<div class="ic" id="fav" style="--s:32px;--r:6px"><div>w<i>.</i></div></div>
<div class="ic" id="touch" style="--s:180px;--r:0"><div>w<i>.</i></div></div>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);
await page.locator('.og').screenshot({ path: `${root}public/og.png` });
await page.locator('#fav').screenshot({ path: `${root}public/favicon-32.png`, omitBackground: true });
await page.locator('#touch').screenshot({ path: `${root}public/apple-touch-icon.png` });
await browser.close();
