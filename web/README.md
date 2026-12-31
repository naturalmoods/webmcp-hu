# web — a webmcp.hu Astro-oldala

Statikus oldal: a tartalom **buildkor** olvasódik be a repó `snapshot/` könyvtárából,
futásidejű adatbázis- vagy API-hívás nincs. A kimenet a `dist/`.

## Adatmodell: nyers mérés kontra kurált katalógus

Két réteg van, szándékosan elválasztva:

| | |
|---|---|
| `../snapshot/` | **nyers mérési adat**, a prober gépi exportja. **Kézzel nem szerkesztjük.** |
| `src/data/catalog.json` | **kurált katalógus**: azonosság, aliasok, magyar tartalom. Ezt szerkesztjük. |

A kettőt a `src/lib/catalog.ts` kapcsolja össze. Egy **katalógusbejegyzés egy
webhely**; egy webhelyhez több snapshot-rekord (`sources`) tartozhat, ha ugyanazt
az oldalt több hostról is megmértük. **A kint mutatott darabszámok bejegyzést
számolnak, nem rekordot.**

### Bekerülési szabály

Publikálható az a webhely, amely **magyar nyelvű, vagy igazolhatóan magyar piacot
kiszolgál**, és amelyen **WebMCP-toolokat észleltünk**. A `.hu` végződés önmagában
**nem** elegendő bizonyíték — ezért nincs is rá bizonyítékkód.

A relevancia alapját minden publikált bejegyzésnél rögzítjük, és a kódjait a
validáció **gépileg ellenőrzi** a mért adat ellen:

| kód | mit állít, és mi ellenőrzi |
|---|---|
| `lang:hu` | a mért nyitólap `lang` értéke `hu`-val kezdődik |
| `text:<részlet>` | a részlet szerepel a mért oldalcímben vagy oldalleírásban |
| `host:<részlet>` | a részlet szerepel a kanonikus hostban |

A **megjelenítési nevet** is ellenőrzi a validáció: minden legalább négy karakteres
szavának szerepelnie kell a mért oldalcímben, a mért leírásban vagy a hostban
(kisbetűsítve, ékezet nélkül) — így nem lehet kitalált nevet publikálni.

A **leírás és a kategória** a mért oldalcímből és oldalleírásból van levezetve. Ahol
ez nem elég, a bejegyzés `review` állapotban marad, **rögzített indoklással** —
kitalált tartalmat nem kap. A kategória csak a `CATEGORIES` listából vehető
(`src/lib/catalog.ts`), és kevés, valóban hasznos kategóriát tartalmaz.

### Képességcímkék

A képességek **nem kézi adatok**: a mért, élő toolnevekből állnak elő
(`src/lib/capabilities.ts`, toolnév → magyar címke). Ezért kitalálni nem lehet
őket, és 75 azonos toolkészletű oldalnál sem kell ugyanazt 75-ször leírni. Amelyik
toolnévhez nincs címke, az nem kap kitaláltat — az adatlap technikai része sorolja fel.

**A címke nem azt jelenti, hogy kipróbáltuk.** Toolt soha nem hívunk meg, tehát azt
mondjuk el, mit *hirdet* az oldal, nem azt, hogy működik.

### Dátumok: mérés kontra export

| mező | mit jelent |
|---|---|
| `lastProbeAt` (rekord) | a **mérés** ideje — ennek a maximuma a „Utolsó mérés" |
| `generatedAt` (snapshot) | az **adatexport** ideje, ami későbbi; nem mérési dátum |
| `firstHitAt` (rekord) | az **első saját mérésünk**, amelyben a toolt láttuk — az oldal ennél korábban is közzétehette |

A felület a `catalogStats().measuredAt` értéket mutatja „Utolsó mérés"-ként. Az
export idejét csak megnevezve írjuk ki (`adatexport: …`).

### Amit a `kind` NEM jelent

A prober egyetlen adapter-markert ismer (`shopify-adapter`). A `custom` érték tehát
azt jelenti: *nem ismertünk fel platform-adaptert* — **nem** azt, hogy az oldal saját
implementációt írt. A felület ezért a `kindLabel()` feliratait használja, és a
motorok között nincs rangsor: a lista alapértelmezett sorrendje a megjelenítési név.

### A bejegyzés mezői

```jsonc
{
  "host": "helia-d.hu",              // kanonikus host = stabil azonosító = URL-szegmens
  "aliases": ["www.helia-d.hu", "www.fabulon.hu"],
  "aliasBasis": "Miért ugyanaz a webhely — kötelező, ha van alias",
  "sources": ["helia-d.hu", "www.helia-d.hu", "www.fabulon.hu"],  // mérési bizonyíték
  "displayName": null,               // kurált mezők: mind hiányozhat,
  "description": null,               // kitalálni nem szabad
  "category": null,
  "huRelevance": null,               // { "basis": "…", "evidence": ["lang:hu", …] }
  "state": "published",              // "published" | "review"
  "stateNote": null                  // kötelező, ha "review"
}
```

Publikált bejegyzésnél a `displayName`, `description`, `category` és
`huRelevance.evidence` **kötelező** — enélkül a build megáll. A `review` állapothoz
`stateNote` kell. Képességet a katalógus nem tartalmaz: az a toolokból származik.

**Alapszabály: publikálni csak azt publikáljuk, aminek van katalógusbejegyzése.**
Egy új snapshot-rekord tehát önmagában nem jelenik meg ellenőrzött magyar
webhelyként — nincs adatlapja, nincs a listán, nincs a sitemapben. A `verify`
kiírja, mely rekordok maradtak felülvizsgálandóként.

Invariáns: **a kanonikus host mindig szerepel a saját `sources` listájában.**
Így minden katalógusoldal mögött van tényleges mérés a saját hostján — nem
publikálunk olyan hostot, amit nem mértünk.

### Összevonás (deduplikáció)

Duplikációjelöltet a mérés **saját bizonyítéka** ad, nem a domainhasonlóság: a
rekord `url` mezője az átirányítások utáni **végleges** URL. Ha két rekord
végleges URL-jének hostja azonos, ugyanazt a lapot mértük.

```bash
node catalog-tool.mjs          # duplikációjelöltek, katalóguson kívüli és elavult rekordok
node catalog-tool.mjs --seed   # a katalóguson kívüli rekordokhoz ÖNÁLLÓ bejegyzés
```

A `--seed` **soha nem von össze**: az alias-hozzárendelés emberi döntés, amit az
`aliases` + `aliasBasis` beírása rögzít. Önálló aldomaines szolgáltatásokat
(pl. `szerelvenybolt.hu` és `mester.szerelvenybolt.hu`) nem vonunk össze — külön
a végleges URL-jük, tehát nem is jelöltek.

Az összevonás nem veszít mérési bizonyítékot: a `firstHitAt` a források
legkorábbi, a `lastHitAt`/`lastProbeAt` a legutolsó értéke, a toolok a források
uniója (`firstSeenAt` minimum, `lastSeenAt` maximum), és az adatlap **minden**
forrásrekord nyers adatára hivatkozik.

### A katalógus felülete

Egyetlen közös komponens: **`src/components/Catalog.astro`**, a főoldal rendereli.
A komponens adja a feliratozott keresőt, a kategóriaszűrőt, a találatszámot, a
nulla találatos üzenetet és magát a listát.

Egy találat mutatja: **megjelenítési nevet, domaint, magyar leírást, kategóriát,
észlelt képességeket és az észlelés dátumát**, valamint külön linket az
adatlapra és a külső webhelyre. A motor és a technikai felület
(`document.modelContext`, adapter, `registerTool`) **csak az adatlapon** szerepel
— a `verify` ezt ellenőrzi is a listán.

Alapértelmezett sorrend: **megjelenítési név szerint**, semlegesen. Adapter vagy
implementáció szerinti rangsor nincs.

A lista kártyarács (`repeat(auto-fill, minmax(19rem, 1fr))`): széles nézetben három,
tableten kettő, telefonon egy kártya áll egy sorban. Egy kártya: webhelylogó, név, domain,
magyar leírás, alul a kategória. A kártya `display` értéke szándékosan alacsony
specificitású, hogy a szűrők `display: none` szabálya felülírja. Fölötte logófal (csak a
legalább 96 px-es forrásikonok), középre zárt kereső, témakör-pillek, majd egy sorban a
találatszám, a platform-legördülő és a rendezés. Platform szerinti
rendezésnél a csoportcím a fejléc alatt ragad (`position: sticky`); Chromiumban
megragadva kisebb lesz (`scroll-state` query).

Mobilon nincs táblázat: a lista `<ul>`/`<li>`, egymásba ágyazott kártyák nélkül,
így 360 pixelen sincs vízszintes görgetés. **JavaScript nélkül a teljes lista
olvasható és minden link működik.**

A szűrés CSS-ben fut. A szabályokat buildkor generáljuk minden témakörre, motorra
és képességre. JS-sel a konténer `data-*` attribútuma kapcsolja őket, a váltás
View Transitionben fut (gépelésnél nincs animáció, és `prefers-reduced-motion`
esetén sincs). JS nélkül (`@media (scripting: none)`) közvetlenül a vezérlők
`:checked` állapota szűr `:has()`-szal. A szöveges keresés egy generált
`[data-index*=…]` szabály, a rendezés és az URL-állapot JS. A keresőt, a rendezést
és a találatszámot JS nélkül elrejtjük, ezt a `<noscript>` ki is írja.

### Főoldali szerkesztői elemek

A `src/pages/index.astro` fájl `featuredHosts` listája adja a kézzel kiválasztott
kiemeléseket (legfeljebb három publikált host); a hiányzó host kimarad. Egy
kiemelésnél nincs lapozó, többnél csak kézi lapozás van. A `Catalog.astro`
`sampleHosts` listája szerkesztett webhelypélda, a kérdésgombok pedig
mintakeresések: **egyik sem mért népszerűség vagy keresési analitika**. A
név, leírás és képességek mindig a publikált katalógusból származnak. 

### Canonical és átirányítás

| URL | válasz | canonical | sitemap | indexelés |
|---|---|---|---|---|
| `/` | 200, katalógus | önmaga | benne | igen |
| `/info/<kanonikus>` | 200, adatlap | önmaga | benne | igen |
| `/info/<alias>` | 200, átirányító lap | a **kanonikus** adatlap | **nincs** benne | `noindex, follow` |
| `/info/<review vagy katalóguson kívüli>` | 404 | — | nincs | — |
| `/info`, `/regiszter` | átirányítás a főoldalra | a **főoldal** | **nincs** benne | `noindex` |
| `/regiszter/<host>` | átirányítás: `/info/<host>` (régi név) | az `/info` adatlap | **nincs** benne | `noindex` |

A katalógus kanonikus helye tehát a **főoldal**, az adatlapoké az `/info/<host>`.
A `/regiszter` a régi név: csak átirányítás (`astro.config.mjs` `redirects`). A kizárást a `nonCanonicalPaths()` adja
(`src/lib/catalog.ts`), és az `astro.config.mjs` sitemap-szűrője használja.

A régi adatlapcímek tehát **nem törnek el**: az alias-URL él, `<meta
http-equiv="refresh" content="0; …">`-szel azonnal továbbvisz, és refresh
(vagy JavaScript) nélkül is látható linket ad a kanonikus adatlapra. A canonical
és a sitemap-URL egységesen **záró perjeles**.

Ez a hordozható megoldás: bármilyen statikus kiszolgálón működik. Igazi
`301`-re a tárhely szintjén lehet feljavítani (a telepítési szakasz tétele).

## Előfeltételek

| | |
|---|---|
| Node | 22+ (mérve: v24.20.0) |
| Csomagkezelő | npm (lockfile: `package-lock.json`, `lockfileVersion` 3) |
| **Snapshot** | `../snapshot/index.json` és `../snapshot/sites/*.json` |
| Böngésző a teszthez | Playwright Chromium (revízió **1243**) |

### A snapshot

A build a `web/` **melletti** `snapshot/` könyvtárból olvas — a `snapshot.ts` a
`process.cwd()`-hez képest oldja fel, tehát a build- és verify-parancsokat a `web/`
könyvtárból kell indítani. Más elhelyezés a `SNAPSHOT_DIR` környezeti változóval adható
meg (a `verify.mjs` ugyanezt a változót olvassa).

A snapshot a repóban verziózva van, tehát friss klón után is buildelhető: nincs
külső hálózati előfeltétel. Új mérés exportja: `cd prober && node bin/export.js`
(formátum és szerződés: [`snapshot/README.md`](../snapshot/README.md)).

Ha a snapshot hiányzik, a build és a verify is **azonnal, érthető hibával** áll meg
(`requireSnapshot()` a `src/lib/snapshot.ts`-ben, illetve a `verify.mjs` előfeltétel-
ellenőrzése) — nem nyers `ENOENT`-tel, és nem csak deploykor.

### A tesztböngésző

A Playwright a közös `~/.cache/ms-playwright` cache-t használja. A `@playwright/test`
itt **1.63.0**, ugyanaz a Chromium-revízió (1243), amit a `prober/` is használ — ezért
a teszt letöltés nélkül fut, ha a probert már telepítették. Friss gépen egyszer:

```bash
npx playwright install chromium
```

## Parancsok

```bash
npm ci                # lockfile-alapú, reprodukálható telepítés
npm run check         # astro check (@astrojs/check + typescript, strict tsconfig)
npm run build         # astro build && node verify.mjs  → dist/
npm run verify        # csak a verify újrafuttatása meglévő dist-en
npm test              # Playwright: katalógus-egységtesztek + fixture-buildek + böngészős tesztek
npm run gate          # check → build (+verify) → teszt   ← ez a teljes kapu
npm run catalog       # duplikációjelöltek és felülvizsgálandó rekordok jelentése
npm run dev           # fejlesztői szerver
npm run serve:dist    # a dist statikus kiszolgálása (ugyanaz, amit a teszt indít)
```

Környezeti változók: `SNAPSHOT_DIR`, `CATALOG_FILE`, `OUT_DIR` (build kimenet),
`DIST_DIR` (a verify bemenete), `PREVIEW_PORT`.

A `gate` a reprodukálható ellenőrzési kapu: ezt kell zöldnek látni módosítás után.

### Mit ellenőriz a `verify.mjs`

Nem stílust, hanem hogy az **adat átment-e a buildbe**, és hogy a deduplikáció nem
tört-e el semmit. Beégetett elvárt darabszám nincs: minden szám a katalógusból jön.

- a katalógus formai és **tartalmi** validációja hibátlan (név, magyar leírás,
  érvényes kategória, gépileg ellenőrzött relevanciabizonyíték);
- minden publikált bejegyzésnek van kanonikus adatlapja a saját hostjával,
  `lang="hu"`-val, önmagára mutató canonicallal és az összevont tool-nevekkel;
- az adatlap **minden** forrásrekord nyers adatára hivatkozik, és a `toolCount`
  egyezik az összevont élő toolokkal;
- minden alias-URL él, `noindex`, és a kanonikus adatlapra mutat;
- **minden snapshot-rekord hostja elérhető** — vagy kanonikus, vagy alias oldalon;
- ami nincs a katalógusban vagy `review`, annak **nincs** oldala;
- a lista a publikált halmazt sorolja fel, aliasra nem hivatkozik, és a
  deduplikált darabszámokat mutatja;
- a sitemap duplikáció nélküli, minden kanonikus adatlapot tartalmaz, aliast nem;
- a kurált tartalom (név, leírás, kategória, relevanciaalap) tényleg megjelenik
  az adatlapon, és rajta van az „észleltük, nem hívtuk meg” kikötés;
- **túlzó vagy elavult állítás nincs a publikált felületen**: heti frissítési
  ígéret sehol, a „saját implementáció" kifejezés pedig csak tagadásban állhat;
- a „Utolsó mérés" a **mérési** dátumot mutatja, nem az adatexportét;
- nincs feloldatlan `undefined` / `NaN` / `[object Object]` a kimenetben.

### Mit ellenőriznek a tesztek

| fájl | mit |
|---|---|
| `tests/catalog.spec.ts` | a katalógusréteg logikája **fixture-adaton**: összevonás, bizonyítékmegőrzés, hiányos és katalóguson kívüli rekord, `review`, üres katalógus, validációs hibák, képességszármaztatás — és a **sablonok** átvizsgálása túlzó állításokra |
| `tests/build-fixture.spec.ts` | **teljes buildek** fixture-katalógusokkal: üres katalógus, alias-oldal, sitemap-egyediség, `review`, hiányzó mérési dátum, eltérő export- és mérési dátum, inaktív rekord — és mindegyikre a `verify` is lefut |
| `tests/smoke.spec.ts` | böngészőben az éles buildből: főoldal, katalóguslista, egy adatlap, 404 — kezeletlen konzolhiba nélkül |
| `tests/alias.spec.ts` | böngészőben: minden alias-URL él és a kanonikusra landol, a sitemap egyedi, és a kint mutatott számok a lista hosszával egyeznek |
| `tests/catalog-ui.spec.ts` | a katalógus felülete **mindkét belépési ponton**: feliratozott kereső, kategóriaszűrő + keresés együtt, szűrők törlése, semleges sorrend, találat kötelező tartalma, billentyűzet és látható fókusz, címsorhierarchia, mobil első képernyő, táblázatmentesség, JavaScript nélküli lista és navigáció |
| `tests/typography.spec.ts` | a visszatérő „hiányzó szóköz inline elem előtt” hibaosztály a buildben |

Fixture-ök: `tests/fixtures/snapshot-min/` (teljes, hiányos, alias, katalóguson
kívüli, két önálló aldomaines szolgáltatás, eltűnt toolos rekord) és három
katalógusváltozat. Minden teszt kizárólag helyi, a repóban verziózott adatból
dolgozik — külső webhelyet nem hív, tehát nem függ mérési célpontok
elérhetőségétől.

A fixture-buildek a projekten **belül** kapnak ideiglenes könyvtárat
(`.tmp-build-*`): az Astro átnevezéssel mozgatja a prerender-kimenetet, és `/tmp`
másik fájlrendszeren `EXDEV`-et ad.

Kiszolgáló: `tests/static-server.mjs`, függőség nélküli statikus szerver. Nem az
`astro preview`, mert az Astro 7 preview-ja bizonyos környezetekben automatikusan
háttérfolyamatba megy és a parancs kilép, ezért teszt-webserverként nem determinisztikus.
A saját kiszolgáló a Pages-hez hasonlóan old fel: könyvtár → `index.html`, találat nélkül
→ `404.html` **404-es státusszal**, és helyesen kezeli a pontot tartalmazó útvonalakat
(`/info/aflofarm.hu`).

## Üzemeltetési checklist

Ez egy **statikus Astro-oldal snapshot adattal** — nincsen futásidejű adatbázis vagy API.

### Indulás helyen
```bash
cd web
npm ci              # reprodukálható telepítés
npm run gate        # check + build + verify + test → teljes kapu
```

A `dist/` tartalmazza az éles webhelyet. Statikus kiszolgáló (nginx, Apache, GitHub Pages)
kellene — nincsen `package.json` a `dist/`-ben.

### Üzemeltetés
- **Snapshot frissítés:** új méréshez `cd prober && node bin/export.js` (lásd
  [`snapshot/README.md`](../snapshot/README.md))
- **Katalógus szerkesztés:** `src/data/catalog.json` (kézileg vagy `node catalog-tool.mjs --seed`)
- **Metaadatok felülvizsgálat:** `npm run catalog` (duplikációjelöltek, `review` státusz)
- **Webhelyikonok:** `node scripts/fetch-site-icons.mjs` a `web/` mappából; a heti futás (`ops/heti.sh`)
  is lefuttatja. A katalógus minden bejegyzésére a `src/data/site-icons.json` esetleges rögzített ikonja,
  a kezdőlap ikonhivatkozásai és a `/favicon.ico` közül a legnagyobbat veszi (elérhetetlen webhelynél a régi marad), és 128 px-es PNG-ként menti a
  `public/site-icons/` alá (SVG-t PNG-vé rajzol, saját originről SVG nem megy ki). A forrásméretet a
  `src/data/site-icon-sizes.json` őrzi; a főoldali logófalra csak a legalább 96 px-es ikon kerül.
- **Gate zöld:** deploy előtt `npm run gate` — build, verify, tesztek
- **Deploy:** `npx wrangler pages deploy dist` a `web/` mappából — így a `functions/mcp.ts`
  (MCP-végpont: `/mcp`) is felmegy. Tisztán statikus kiszolgálón az `/mcp` nem él, a WebMCP igen.
- **Saját eszközök:** `src/lib/tools.ts` — ezeket regisztrálja az oldal WebMCP-n, és ezeket adja az `/mcp`;
  a `tests/webmcp-self.spec.ts` ellenőrzi, hogy a kettő egyezik.
- **MCP-korlátok:** legfeljebb 64 KiB kérés, chunkolt törzsnél is; a túllépés `413`.
  A JSON-RPC-azonosító és a tool-argumentumok típusát és hosszát ellenőrizzük.
  Regressziós teszt: `tests/mcp-security.spec.ts`.

### Nyitott blokkolók
- **hello@webmcp.hu postafiók**: működése még nem igazolt. Az oldal ajánlja, de a
  tulajdonosnak ellenőriznie kell, hogy valóban fogad-e.
- **Éles domain és hosting**: még nincsen operacionalizálva.
- **Nincs backend**, nincs fiók, nincs API-bővítés — statikus oldal + adatexport.

## Ismert, még nem javított tételek

- Nincs `favicon.ico` a `public/`-ban; a smoke teszt ezt az egy kérést szándékosan
  kihagyja a hibafigyelésből.
  Az ikonokat (`favicon-32.png`, `apple-touch-icon.png`) és a közös megosztási
  képet (`og.png`) a `node scripts/brand-images.mjs` állítja elő újra.
- A canonical és a sitemap **záró perjeles**, a belső linkek perjel nélküliek. Az
  `astro.config.mjs` `trailingSlash: 'ignore'` mellett ez működik, de a két forma
  nem egyezik.
- A `404.html` saját canonicalt kap (`https://webmcp.hu/404/`).
- Az alias-URL-ek `meta refresh`-sel irányítanak át, nem `301`-gyel — ez a
  telepítési szakaszban javítható a tárhely szintjén.
- Az `npm ci` jelzi, hogy az `esbuild` `postinstall` szkriptje az npm 11 új
  jóváhagyási szabálya miatt nem futott le. A build és a tesztek ettől függetlenül
  lefutnak; ha egy környezetben mégis kell, `npm install-scripts approve esbuild`.

Ezek a SEO/telepítés szakasz tételei, nem a jelenlegi kapu része.
