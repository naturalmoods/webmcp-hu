# snapshot — a magyar WebMCP-állapot nyílt adatkészlete

Ez a könyvtár **verziózva van a repóban**, szándékosan. Három dolgot ad ezzel:

1. **Idősort** — minden mérés egy commit, tehát a `git log snapshot/` megmutatja,
   ki tett közzé WebMCP-toolt és ki vett vissza. Ez az, amit a webmcp.com nem ad.
   (A mérést egyelőre kézzel indítjuk; ütemezett futás még nincs.)
2. **Deploy-t** — a Cloudflare Pages build push-ra indul, nem kell deploy-hook.
3. **Nyílt adatkészletet** — a `sites.csv` és a JSON-ok közvetlenül használhatók.

Előállítja: `cd prober && node bin/export.js` (a lokális SQLite-ból; később a Worker
éjszakai cronja ugyanezt a formátumot írja D1-ből).

## Fájlok

| fájl | mire jó |
|---|---|
| `index.json` | lista + statisztika, toolok **nélkül** — ez hajtja a `/regiszter` oldalt |
| `sites/<host>.json` | egy oldal részletei a toolokkal és input-sémákkal — a `/regiszter/:host` oldalak |
| `sites.csv` | lapos nézet: host, státusz, `kind`, platform, nyelv, surface, tool-szám, dátumok |

A CSV képletként értelmezhető szöveges mezői aposztróf (`'`) előtagot kapnak,
hogy táblázatkezelőben megnyitva se váljanak képletté. A JSON-adat változatlan.

A **kurált** katalógus (magyar leírás, kategória, aliasok) nem itt van, hanem a
`web/src/data/catalog.json`-ban — lásd `web/README.md`. Ez a könyvtár csak nyers
mérési adat, kézzel nem szerkesztjük.

## A szerződés

A `version` mező a formátum verziója. **Törő változás esetén nő**, és a fogyasztónak
(Astro-build, Worker) ellenőriznie kell. Jelenlegi: **1**.

```jsonc
{
  "version": 1,
  "generatedAt": "2026-09-07T09:07:38.421Z",
  "attribution": { "producedBy": "...", "seedSources": [...], "globalCatalog": "..." },
  "stats": {
    "sites":   { "live": 86, "clean": 2 },      // sites.status szerinti bontás
    "live":    86,
    "kinds":   { "platform-adapter": 83, "custom": 3 },
    "tools":   { "live": 839, "removed": 0 },
    "surfaces":  [ { "surface": "document.modelContext", "hosts": 84, "tools": 833 } ],
    "platforms": [ { "platform": "shopify", "domains": 98, "strong": 84, "adapter": 84, "mention": 0 } ],
    "topTools":  [ { "name": "get_product", "sites": 84 } ],
    "coverage":  { /* lásd alább */ },
    "runs":      [ { "runId": "...", "tier": "...", "domainsProbed": 31141, "hits": 87 } ]
  },
  "sites": [ {
    "host": "gymbeam.hu", "url": "...", "title": "...", "status": "live",
    "kind": "custom",                    // 'platform-adapter' | 'custom' | null
    "platform": [], "lang": "hu-HU",
    "surface": "navigator.modelContext", "api": "registerTool",
    "toolCount": 4,
    "firstHitAt": "...", "lastHitAt": "...", "lastProbeAt": "...",
    "tools": [ { "name": "...", "description": "...", "inputSchema": {…}, "removedAt": null } ]
  } ]
}
```

### `kind` — mit jelent, és mit NEM

A 86 magyar találatból **83 azonos, 10 toolos Shopify-készlet**: a Shopify
platform-szinten adja az adaptert az áruházainak. A `kind` ezt jelöli.

**A `kind` felismerést jelöl, nem szerzőséget.** A `classifyKind()` egyetlen
adapter-markert ismer (`shopify-adapter`); ha azt nem látja, `custom`-ot ír. A
`custom` tehát azt jelenti: *nem ismertünk fel platform-adaptert*. **Nem** jelenti,
hogy az oldal saját implementációt írt — lehet olyan adapter is, amit nem ismerünk.

A fogyasztó (weboldal) ezért nem „saját implementáció" néven mutatja:

| `kind` | felirat a felületen |
|---|---|
| `platform-adapter` | felismert platform-adapter |
| `custom` | nem ismertünk fel platform-adaptert |

### `generatedAt` — export, nem mérés

A `generatedAt` az **adatexport** ideje, ami későbbi, mint a mérés. A mérés ideje a
rekordok `lastProbeAt` mezője; a weboldal ennek a maximumát mutatja „Utolsó
mérés"-ként. A kettőt ne keverd össze.

### `coverage` — a becsületes olvasás kulcsa

```jsonc
{
  "domainsRecorded": 35858,   // ennyi magyar domainről van megfigyelésünk
  "measured": 31141,          // ennyit tudtunk HTTP-vel megnézni
  "clean": 24693,             // megnéztük, nincs WebMCP-jel a HTML-ben
  "dnsDead": 4717,            // a név nem oldható fel (két resolver egyetértésével)
  "hostDead": 1580,           // a név feloldható, de a host nem válaszol
  "error": 1441,
  "blocked": 3331,            // FIGYELEM: ennek nagy része nem tiltás
  "trueDisallow": 597,        // ennyi tilt minket valóban robots.txt-ben
  "truncatedUncertain": 1949  // a 400 KB olvasási plafont elérte, jel nélkül → BIZONYTALAN
}
```

Két dolgot **nem** szabad ezekből állítani:

- **`clean` ≠ „nincs WebMCP-je".** A platform-passz csak a HTML-t olvassa; a JS
  bundle-be csomagolt implementációt nem látja (arra van az előszűrő, 5,7 kérés/domain).
- **`blocked` ≠ „kizártak minket".** Valódi `robots.txt`-tiltás ebből 597 (1,9%);
  a többi a robots.txt elérési hibája (1 828 időtúllépés, 610 elérhetetlen, 296 5xx),
  amit konzervatívan tiltásként kezelünk.

A `truncatedUncertain` sorokat sem szabad tisztának mutatni: ott a 400 KB-os plafon
miatt elvileg lehet később adapter a lapon.
