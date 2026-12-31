# webmcp.hu

Katalógus azokról a magyar weboldalakról, amelyek **WebMCP** eszközöket kínálnak az AI ügynököknek.
Élő oldal: [webmcp.hu](https://webmcp.hu)

A WebMCP-vel egy weboldal a böngészőben teszi közzé, mit tud elvégezni rajta egy AI ügynök, például
keresni vagy kosárba tenni. Ez a repó hetente megméri, mely magyar oldalak használják, és az eredményből
építi fel a katalógust. A mérés csak észleli az eszközöket, egyiket sem hívja meg.

Magyar szolgáltatások MCP szervereit keresed? Azokat a testvéroldal gyűjti:
[mcplist.hu](https://mcplist.hu) ([forráskód](https://github.com/naturalmoods/mcplist-hu)).

## Hiányzik egy oldal?

Küldd be a [webmcp.hu/bekuldes](https://webmcp.hu/bekuldes) űrlapon. Hibát vagy javaslatot issue-ban várunk.

## Futtatás

Node 22 vagy újabb kell hozzá.

```bash
cd web
npm ci
npm run dev
```

## Felépítés

| | |
|---|---|
| [`web/`](web/README.md) | az oldal (Astro, Cloudflare Pages) és a kurált katalógus |
| [`prober/`](prober/README.md) | a böngészős mérés |
| [`snapshot/`](snapshot/README.md) | a mérések nyers eredménye |
| [`ops/`](ops/README.md) | a heti automatikus futás |
| `db/`, `seeds/` | adatbázisséma és a mérendő oldalak listái |

## Licenc

Készíti a [Cre-Art Stúdió Bt.](https://creart.hu)

- **Kód** (`prober/`, `web/`, `ops/`, `db/`): [MIT](LICENSE).
- **Kurált katalógusadat** (`web/src/data/catalog.json`: megjelenített nevek, leírások,
  kategóriák, magyar relevancia és indoklása): [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.hu).
  Felhasználáskor hivatkozz a webmcp.hu-ra.
- **Nem a mieink, ezért egyik licenc alá sem tartoznak:**
  - a webhelyek logói (`web/public/site-icons/`), nevei és védjegyei a tulajdonosaiké;
  - a mért oldalcímek, leírások és eszközleírások (`snapshot/`, `web/src/data/native-audit.json`)
    a webhelyekről származnak, a jogok a tulajdonosaikat illetik;
  - a globális WebMCP katalógus adataira a [webmcp.com](https://webmcp.com) API-ját
    használjuk, attribúcióval; ezekre a webmcp.com feltételei vonatkoznak.
