# Célzott ellenőrzések

## palotajatekok.hu — 2026-09-08

A `palotajatekok-2026-09-08.json` élő böngészős ellenőrzés eredménye, nem a snapshot átírása.

- A nyitólap HTTP 200 választ adott.
- A HTML-ben `script#seopress-webmcp` található.
- A szkript `search_site` és `fetch_as_markdown` eszközöket deklarál.
- Normál tesztböngészőben a `navigator.modelContext` hiányzott. A szkript ilyenkor kilép, nem regisztrál.
- Egy külön, friss lapon, a betöltés előtt beállított `navigator.modelContext.provideContext` megfigyelővel mindkét regisztráció rögzíthető volt. Mindkét eszköz kapott `execute` függvényt.
- Az `execute` függvényeket nem hívtuk meg. Nem igazoltuk a keresési végpont működését, a Markdown-választ vagy a natív böngészőkompatibilitást.

Következtetés: az oldalon van feltételes WebMCP-regisztrációs kód, de ez nem azonos egy tetszőleges böngészőben működő WebMCP-funkcióval. Az ellenőrzés nem bizonyítja a többi katalógusbejegyzés aktuális állapotát.
