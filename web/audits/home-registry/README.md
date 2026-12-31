# Főoldali csomagregiszter – ellenőrzés

## Változások

- `src/pages/index.astro`: egysoros, 36px-es desktopcímsor; monospace adatsor valós oldalszámmal, toolösszeggel és Budapest időzónájában formázott mérési idővel.
- `src/components/Catalog.astro`: első négy toolnév és `+N`, platformcímke, méréskori státusz és relatív idő. Platformnézetben a közös készlet csak a csoport fejlécében szerepel; a sorok csak az eltérést adják hozzá. A szűrés üres csoportokat nem hagy maga után.
- `src/pages/regiszter/[host].astro`: teljes toolnév–leírás lista összecsukás nélkül; paraméterek és technikai adatok továbbra is a részletekben.
- `src/styles/global.css`, `tokens.css`, `public/favicon.svg`: semleges alap, 1px-es elválasztók, szorosabb sorok, 3px-es vezérlősarkok. A felhasználó későbbi kérésére a főoldali szójel, kijelölt témakör és fókuszjelzés kék akcentust (`#1D4ED8`) kapott; a címsor és státuszszínek nem változtak.

A Familjen Grotesk, Hanken Grotesk és meglévő Geist Mono maradt. Nem került be új függőség. Az adatforrások, publikálási szabályok, URL-ek, navigációcímkék, mezőazonosítók, keresési és szűrési feltételek nem változtak.

## Pontosítások a leíráshoz képest

- Az eredeti „szín kizárólag státuszt jelöl” szabályt a későbbi „Valami szín legyen benne” kérés módosította: a főoldal az interaktív elemekhez kék akcentust használ.
- A státusz „Elérhető a méréskor”, nem élő rendelkezésreállási ígéret. A toolok meghívását a mérés nem teszteli. A publikált 42 oldal mind igazolt; részleges vagy nem válaszoló állapotot nem találtunk ki.
- Mobilon a témakörök natív, billentyűzettel is nyitható `details` elemben vannak. Kinyitva a kategóriák és darabszámaik tördelődnek, vízszintes görgetés nélkül. JavaScript nélkül nyitva maradnak.
- A relatív idő betöltéskor frissül. JavaScript nélkül a pontos, abszolút időpont olvasható.

## Képernyőképek

A végleges buildből, Chromiumban készültek, mindet vizuálisan ellenőriztem:

- [1440 × 900, névsorrend](1440.png)
- [390 × 900, névsorrend](390.png)
- [1440 × 900, platformnézet](1440-platform.png)
- [390 × 900, platformnézet](390-platform.png)
- [390 × 900, adatlap toolleírásai](390-tools.png)

1440 × 900-on a címsor egysoros, a kereső és hat teljes sor a hajtás felett van. A harmadik sor alja 666px körül van. 390px-en az első teljes sor is látható; az elemek egymás alá rendeződnek és a toolnevek tördelődnek. Egyik nézetben sincs vízszintes görgetés.

Az After Hours, AMNESIA és Anybody sorából kattintás nélkül kiolvasható az `add_to_cart`, `browse_store`, `cancel_cart`, `get_cart`, valamint a további hét toolra utaló `+7`.

## Tilos lista – pontonként

1. Nagy, dekoratív statisztikaszám: nincs; egy 13px-es adatsor van.
2. Színnel kiemelt szó a címsorban: nincs.
3. Krém/bézs háttér és rozsda/terrakotta akcentus: nincs; háttér `#FAFAFA`, szöveg `#111`. A mérési státusz színei mellett a későbbi kérés szerint kék interaktív akcentus jelenik meg.
4. Pill input és chip: nincs; a kereső és szűrők sarokkerekítése 3px.
5. Ikon, illusztráció, emoji, sparkle a főoldali tartalomban: nincs. A kis státuszjelző mérési információt hordoz.
6. Önmagában álló nyíl vagy ismételt „11 eszköz →”: nincs; a sorban tényleges toolnevek vagy a csoporthoz képesti eltérések szerepelnek.

Árnyék, gradient és háttérkártya sincs a főoldalon. A másodlagos szöveg kontrasztja 6,71:1, az elérhető státuszé 6,99:1. A szűrők, mobil témakörválasztó és sorlinkek billentyűzettel elérhetők, látható fókusszal.

## Ellenőrzések

```sh
cd web
npm run check
npm run build
npm test -- --workers=4
```

Az eredeti átalakítás ellenőrzése: build és adatellenőrzés sikeres; **117 teszt sikeres**. Az Astro checkben nincs hiba vagy warning; egy korábbi, nem használt változóra vonatkozó hint maradt a `tests/catalog-search.spec.ts:37` helyen.

A későbbi kék akcentus után a build és a **15 célzott főoldali teszt** ismét sikeres, beleértve a kijelölt szűrő és szójel kontrasztját. A teljes tesztcsomag újrafuttatása 180 másodperces végrehajtási időkorlátnál megszakadt; addig nem jelzett teszthibát. A megszakított fixture-teszt ideiglenes exportdátumát visszaállítottam, a hátramaradt tesztszervert leállítottam. A `git diff --check` sikeres.
