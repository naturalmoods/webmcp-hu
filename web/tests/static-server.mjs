// Minimális statikus kiszolgáló a lebuildelt dist-hez, függőség nélkül.
//
// Miért nem `astro preview`: az Astro 7 preview-ja bizonyos környezetekben
// (agent-detektálás) automatikusan háttérfolyamatba megy és a parancs kilép,
// ezért teszt-webserverként nem determinisztikus. Ez a szkript előtérben fut,
// és a Cloudflare Pages-hez hasonló feloldást ad: könyvtár → index.html,
// kiterjesztés nélküli út → <út>/index.html, találat nélkül → 404.html (404).
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize, resolve } from 'node:path';

const DIST = resolve(process.env.DIST_DIR ?? 'dist');
const PORT = Number(process.env.PREVIEW_PORT ?? 4331);
const HOST = process.env.PREVIEW_HOST ?? '127.0.0.1';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

async function isFile(p) {
  try { return (await stat(p)).isFile(); } catch { return false; }
}

/** Az URL-útvonalból fájl — a dist-en kívülre mutató utat elutasítjuk. */
async function resolveFile(urlPath) {
  const clean = normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, '');
  const abs = join(DIST, clean);
  if (!abs.startsWith(DIST)) return null;

  // A kiterjesztés-vizsgálat itt nem elég: a hostnevek pontot tartalmaznak
  // (`/info/aflofarm.hu`), ezért a könyvtár-feloldás mindig fallback marad.
  const candidates = clean.endsWith('/') || clean === ''
    ? [join(abs, 'index.html')]
    : [...(extname(abs) ? [abs] : []), join(abs, 'index.html'), `${abs}.html`];

  for (const c of candidates) if (await isFile(c)) return c;
  return null;
}

const server = createServer(async (req, res) => {
  const urlPath = new URL(req.url, `http://${HOST}`).pathname;
  const file = await resolveFile(urlPath);

  if (file) {
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(await readFile(file));
    return;
  }

  const notFound = join(DIST, '404.html');
  if (await isFile(notFound)) {
    res.writeHead(404, { 'content-type': TYPES['.html'] });
    res.end(await readFile(notFound));
    return;
  }
  res.writeHead(404, { 'content-type': TYPES['.txt'] });
  res.end('404');
});

server.listen(PORT, HOST, () => {
  console.log(`dist kiszolgálva: http://${HOST}:${PORT}/  (forrás: ${DIST})`);
});
