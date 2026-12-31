# prober: a WebMCP eszközök felderítése

## Miért nem elég egy `curl`-alapú crawler

A toolokat a lap **futásidőben** regisztrálja (`document.modelContext.registerTool(...)`),
tehát a HTML-ben nincs semmi. Böngésző kell hozzá — de nem WebMCP-képes böngésző: a
prober **maga adja oda a felületet** a lap betöltése előtt (`prober/shim.js`, Playwright
`addInitScript`), és a feature-detektáló oldalak ettől regisztrálnak. Így bármelyik sima
Chromiumban működik a detekció, Chrome beta és flag nélkül.

## Etikai és jogi határok

- **Soha nem futtatunk toolt.** Csak felderítés; az `executeTool` a shimben szándékosan
  hibára fut. Ez nem technikai, hanem jogi és etikai határ.
- **robots.txt-tisztelet**, azonosítható User-Agent (`WebMCPHU-Bot/0.2
  (+https://webmcp.hu/meres)`), egy navigáció hostonként futásonként.
- A `/meres` oldal magyarul elmagyarázza, mit csinálunk, és opt-out e-mail-címet ad.
  A régi `/prober` cím ide irányít. (A `prober/` könyvtár neve belső, maradt.)

## Használat

```bash
cd prober && npm ci && npx playwright install chromium

node bin/seed.js                        # Tranco + DomCop → seeds/tier-a.txt, tier-b.txt
node bin/funnel-b.js                    # webmcp.com + GitHub poll, magyar-szűrve
node bin/platform.js ../seeds/tier-a.txt   # platform × WebMCP kereszttábla (1 kérés/domain)
node bin/probe.js ../seeds/tier-a.txt   # böngészős mérés → lokális SQLite
npm test                                # egység- és helyi Chromium-biztonsági tesztek
```

Minden beállítás környezeti változóból jön (`prober/src/config.js`), hogy a homelab →
Hetzner átállás egy `docker run` legyen, ne migráció. A fontosabbak:

| változó | alap | mire jó |
|---|---|---|
| `CONCURRENCY` | 2 | párhuzamos böngésző-kontextusok |
| `SINK` | `sqlite` | `sqlite` \| `jsonl` |
| `RESPECT_ROBOTS` | `true` | **ne kapcsold ki** éles mérésnél |
| `DNS_SERVERS` | `1.1.1.1,1.0.0.1` | lásd lentebb, miért nem a rendszer-resolver |
| `GRACE_MS`, `GRACE_EXTRA_MS` | 3500, 5000 | várakozás a késői tool-regisztrációra |

## Biztonsági korlátok

- Csak publikus IP-címekre kapcsolódik, az átirányításoknál és a JS-bundle-öknél is.
  A Chromium helyi CONNECT-proxyn keresztül megy: az ellenőrzött DNS-válasz IP-jére
  kapcsolódunk, így nincs külön böngészős névfeloldás vagy loopback-kivétel.
- A TLS-tanúsítványok ellenőrzése kötelező. A Chromium sandbox bekapcsolva marad;
  nem root felhasználó és működő sandbox-környezet kell, nincs biztonságtalan fallback.
- Legfeljebb 512 tool, 2 MiB összes metaadat, 64 KiB input-séma fogadható el.
  Hibás vagy túlméretes metaadat sikertelen mérés, nem „clean”, és nem állítja le a batch-et.

## Amit a mérések tanítottak

A **csendben adatot romboló** csapdák, amiket élesben elkövettünk, köztük:

- a **rendszer DNS-resolver** erre a terhelésre hazudik: ugyanazon 1000 `.hu` domainen
  606-ot mondott halottnak, miközben két publikus resolver egyetértően 124-et;
- egy **HTTP 404-es hibalap** nem bizonyíték a toolok eltűnésére (az `ingest-core`
  szemantikája szerint különben letörölte volna egy élő oldal tool-történetét);
- az **`á é í ó ö ü ú` nem magyar-detektor** (szlovák, lengyel, cseh, portugál, norvég
  szövegre is illeszkedik) — gyakorlatilag csak az `ő` és az `ű` az;
- az **MCP nem WebMCP**: a `registerTool` szó a szerver-oldali MCP szótárában is benne van.
