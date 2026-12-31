import { test, expect } from '@playwright/test';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { catalogFrom, displayName, CATEGORIES } from '../src/lib/catalog.ts';

// Böngésző nélküli tesztek: a katalógusréteg logikája fixture-adaton. A fixture
// a repóban van, tehát semmilyen külső webhely elérhetőségétől nem függ.
const FIX = join(process.cwd(), 'tests', 'fixtures');
const SNAP = join(FIX, 'snapshot-min');

const minimal = () => catalogFrom(join(FIX, 'catalog-min.json'), SNAP);
const empty = () => catalogFrom(join(FIX, 'catalog-empty.json'), SNAP);
const review = () => catalogFrom(join(FIX, 'catalog-review.json'), SNAP);

test.describe('katalógusréteg', () => {
  test('a jóváhagyott www-alias egyetlen találatot ad', () => {
    const c = minimal();
    const hits = c.publishedSites().filter(
      (s) => s.host === 'teljes.example' || s.aliases.includes('teljes.example')
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]!.aliases).toEqual(['www.teljes.example']);
    expect(hits[0]!.sources).toEqual(['teljes.example', 'www.teljes.example']);
    // A www-rekord nem külön bejegyzés.
    expect(c.publishedSites().map((s) => s.host)).not.toContain('www.teljes.example');
  });

  test('az összevonás nem veszít mérési bizonyítékot', () => {
    const c = minimal();
    const s = c.publishedSites().find((x) => x.host === 'teljes.example')!;
    // A legkorábbi észlelés a www-rekordból jött (2026-08-20), nem a kanonikusból.
    expect(s.measured.firstHitAt).toBe('2026-08-20T08:00:00.000Z');
    expect(s.measured.lastHitAt).toBe('2026-09-05T10:00:00.000Z');
    expect(s.measured.sourceCount).toBe(2);
    // A tool sem veszti el a korábbi első észlelését.
    const { tools } = c.catalogSiteDetail('teljes.example');
    expect(tools.map((t) => t.name).sort()).toEqual(['browse_store', 'get_product']);
    expect(tools.find((t) => t.name === 'get_product')!.firstSeenAt).toBe('2026-08-20T08:00:00.000Z');
  });

  test('önálló aldomaines szolgáltatások nem olvadnak össze', () => {
    const hosts = minimal().publishedSites().map((s) => s.host);
    expect(hosts).toContain('szolgaltatas.example');
    expect(hosts).toContain('bolt.szolgaltatas.example');
    const alias = minimal().publishedSites().flatMap((s) => s.aliases);
    expect(alias).not.toContain('bolt.szolgaltatas.example');
    expect(alias).not.toContain('szolgaltatas.example');
  });

  test('a hiányos mérési adat nem lesz kitalálva', () => {
    const s = minimal().publishedSites().find((x) => x.host === 'hianyos.example')!;
    // A mért oldal semmit nem adott: se címet, se leírást, se nyelvet, se dátumot.
    expect(s.measured.title).toBeNull();
    expect(s.measured.description).toBeNull();
    expect(s.measured.firstHitAt).toBeNull();
    expect(s.measured.surface).toBeNull();
    expect(s.measured.kind).toBeNull();
    expect(s.measured.lang).toBeNull();
    // A kurált tartalom viszont megvan, és a relevanciaalapja a hostból jön.
    expect(s.curated.huRelevance?.evidence).toEqual(['host:hianyos']);
    expect(displayName(s)).toBe('Hiányos');
  });

  test('a képességcímkék a mért toolnevekből származnak, nem kézi adatból', () => {
    const c = minimal();
    const s = c.publishedSites().find((x) => x.host === 'teljes.example')!;
    const labels = s.capabilities.map((x) => x.label);
    expect(labels).toContain('Termékkeresés');
    expect(labels).toContain('Kategóriaböngészés');
    // Minden címke mögött tényleg megfigyelt toolnév áll.
    const measured = new Set(
      c.catalogSiteDetail('teljes.example').tools.filter((t) => !t.removedAt).map((t) => t.name)
    );
    for (const cap of s.capabilities) {
      expect(cap.tools.length).toBeGreaterThan(0);
      for (const t of cap.tools) expect(measured, `${cap.label} → ${t}`).toContain(t);
    }
    // Az eltűnt toolos oldal nem kap képességcímkét.
    expect(c.publishedSites().find((x) => x.host === 'eltunt.example')!.capabilities).toEqual([]);
  });

  test('a publikáláshoz név, magyar leírás, érvényes kategória és relevanciaalap kell', () => {
    for (const s of minimal().publishedSites()) {
      expect(s.curated.displayName, s.host).toBeTruthy();
      expect(s.curated.description, s.host).toBeTruthy();
      expect(CATEGORIES as readonly string[], s.host).toContain(s.curated.category!);
      expect(s.curated.huRelevance?.evidence?.length, s.host).toBeGreaterThan(0);
    }
  });

  test('a katalógusban nem szereplő új rekord nem publikálódik', () => {
    const c = minimal();
    expect(c.publishedSites().map((s) => s.host)).not.toContain('uj.example');
    expect(c.bySlug().has('uj.example')).toBe(false);
    expect(c.catalogStats().uncoveredRecords).toEqual(['uj.example']);
  });

  test('a `review` bejegyzésnek nincs oldala, de a katalógusban benne van', () => {
    const c = review();
    expect(c.catalogSites().map((s) => s.host)).toContain('hianyos.example');
    expect(c.publishedSites().map((s) => s.host)).not.toContain('hianyos.example');
    expect(c.bySlug().has('hianyos.example')).toBe(false);
    expect(c.catalogStats().reviewed).toBe(1);
  });

  test('az üres katalógus nem hibázik, csak semmit nem publikál', () => {
    const c = empty();
    expect(c.validateCatalog()).toEqual([]);
    expect(c.publishedSites()).toEqual([]);
    expect(c.catalogSites()).toEqual([]);
    expect(c.aliasPaths()).toEqual([]);
    const st = c.catalogStats();
    expect(st.sites).toBe(0);
    expect(st.tools).toBe(0);
    // Minden rekord felülvizsgálandó marad — de semmi nem publikálódik.
    expect(st.uncoveredRecords).toHaveLength(7);
  });

  test('a darabszámok deduplikált webhelyet számolnak', () => {
    const c = minimal();
    const st = c.catalogStats();
    // 7 snapshot-rekord → 5 bejegyzés (1 összevonás, 1 katalóguson kívüli rekord).
    expect(st.sites).toBe(c.publishedSites().length);
    expect(st.sites).toBe(5);
    // A tool-összeg a bejegyzések összevont tooljainak összege.
    const byHand = c.publishedSites().reduce((a, s) => a + s.measured.toolCount, 0);
    expect(st.tools).toBe(byHand);
    // A teljes.example két rekordból is csak 2 toolt ad, nem 4-et.
    expect(c.publishedSites().find((s) => s.host === 'teljes.example')!.measured.toolCount).toBe(2);
  });

  test('az alias-útvonalak a kanonikus mellé, nem helyette jönnek', () => {
    const c = minimal();
    expect(c.aliasPaths()).toEqual(['/info/www.teljes.example']);
    expect(c.bySlug().get('www.teljes.example')).toMatchObject({ isAlias: true });
    expect(c.bySlug().get('teljes.example')).toMatchObject({ isAlias: false });
    expect(c.bySlug().get('www.teljes.example')!.site.host).toBe('teljes.example');
  });

  test('az inaktív rekord toolja megmarad eltávolítottként', () => {
    const c = minimal();
    const s = c.publishedSites().find((x) => x.host === 'eltunt.example')!;
    expect(s.measured.status).toBe('gone');
    expect(s.measured.toolCount).toBe(0);
    const { tools } = c.catalogSiteDetail('eltunt.example');
    expect(tools).toHaveLength(1);
    expect(tools[0]!.removedAt).toBe('2026-09-05T10:00:00.000Z');
  });
});

test.describe('katalógus-validáció', () => {
  // Az ideiglenes katalógusfájlok a rendszer temp könyvtárába mennek, nem a repóba.
  const tmpCatalog = (name: string, entries: unknown[]): string => {
    const file = join(mkdtempSync(join(tmpdir(), 'webmcp-katalogus-')), name);
    writeFileSync(file, JSON.stringify({ version: 1, entries }));
    return file;
  };

  test('a hibás bejegyzéseket megfogja', () => {
    const file = tmpCatalog('rossz.json', [
      { host: 'teljes.example', sources: ['teljes.example'] },
      { host: 'teljes.example', sources: ['teljes.example'] },
      { host: 'hianyos.example', sources: ['nincs-ilyen.example'] },
      { host: 'szolgaltatas.example', aliases: ['bolt.szolgaltatas.example'] },
      { host: 'eltunt.example', state: 'review' },
    ]);
    const errors = catalogFrom(file, SNAP).validateCatalog();
    const joined = errors.join('\n');
    expect(joined).toContain('duplikált host');
    expect(joined).toContain('nincs a snapshotban');
    expect(joined).toContain('a kanonikus host nem szerepel a `sources` között');
    expect(joined).toContain('nincs `aliasBasis`');
    expect(joined).toContain('`review` állapot `stateNote` nélkül');
  });

  test('a nem álló relevanciabizonyítékot megfogja', () => {
    const file = tmpCatalog('bizonyitek.json', [
      {
        host: 'teljes.example',
        sources: ['teljes.example'],
        displayName: 'Teljes Példa',
        description: 'Leírás.',
        category: 'Divat és kiegészítők',
        // A `lang:hu` áll, a `text:` és a `host:` nem — és van ismeretlen kód is.
        huRelevance: {
          basis: 'x',
          evidence: ['lang:hu', 'text:ilyen szöveg nincs a mérésben', 'host:masikdomain', 'tld:hu'],
        },
      },
      {
        host: 'hianyos.example',
        sources: ['hianyos.example'],
        displayName: 'Kitalált Név',
        description: 'Leírás.',
        category: 'Nincs ilyen kategória',
        huRelevance: { basis: 'x', evidence: ['lang:hu'] },
      },
    ]);
    const joined = catalogFrom(file, SNAP).validateCatalog().join('\n');
    expect(joined).toContain('`text:ilyen szöveg nincs a mérésben` bizonyíték nem áll');
    expect(joined).toContain('`host:masikdomain` bizonyíték nem áll');
    expect(joined).toContain('ismeretlen bizonyítékkód: tld:hu');
    // A hiányos rekord `lang` értéke null, tehát a `lang:hu` sem áll rá.
    expect(joined).toContain('a `lang:hu` bizonyíték nem áll');
    expect(joined).toContain('érvénytelen kategória: Nincs ilyen kategória');
    // A kitalált megjelenítési nevet is megfogja.
    expect(joined).toContain('a `displayName` nem vezethető vissza a mért adatra');
  });

  test('a publikált, de tartalom nélküli bejegyzést megfogja', () => {
    const file = tmpCatalog('tartalom.json', [{ host: 'teljes.example', sources: ['teljes.example'] }]);
    const joined = catalogFrom(file, SNAP).validateCatalog().join('\n');
    expect(joined).toContain('publikált, de nincs `displayName`');
    expect(joined).toContain('publikált, de nincs magyar `description`');
    expect(joined).toContain('publikált, de nincs `category`');
    expect(joined).toContain('publikált, de nincs `huRelevance.evidence`');
  });

  test('érvénytelen katalógusnál a bejegyzések betöltése megáll', () => {
    const file = tmpCatalog('ervenytelen.json', [{ host: 'nincs-ilyen.example' }]);
    expect(() => catalogFrom(file, SNAP).publishedSites()).toThrow(/hibát tartalmaz/);
  });
});

test.describe('túlzó állítások a forrásban', () => {
  // A kapu előírja a *forrás* átvizsgálását is: ne csak a mai buildben ne
  // legyen benne a régi állítás, hanem a sablonokban se térhessen vissza.
  const SRC = join(process.cwd(), 'src');

  const astroFiles = (): string[] => {
    const out: string[] = [];
    const walk = (dir: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (e.name.endsWith('.astro')) out.push(full);
      }
    };
    walk(SRC);
    return out;
  };

  test('a sablonokban nincs heti frissítési ígéret', () => {
    for (const f of astroFiles()) {
      const src = readFileSync(f, 'utf8');
      expect(src.toLowerCase(), f).not.toContain('hetente');
      expect(src.toLowerCase(), f).not.toContain('heti idősor');
    }
  });

  test('a sablonokban a „saját implementáció” csak tagadásban áll', () => {
    for (const f of astroFiles()) {
      const src = readFileSync(f, 'utf8');
      for (const sentence of src.split(/(?<=[.!?])\s+/)) {
        if (!sentence.toLowerCase().includes('saját implementáci')) continue;
        expect(/\bnem\b/i.test(sentence), `${f}: ${sentence.trim().slice(0, 140)}`).toBe(true);
      }
    }
  });

  test('a sablonok nem az adatexport idejét nevezik mérésnek', () => {
    for (const f of astroFiles()) {
      const src = readFileSync(f, 'utf8');
      // A `generatedAt` az export ideje; „Utolsó mérés” mellett nem állhat.
      const bad = src.includes('Utolsó mérés') && /Utolsó mérés[^<]*\{[^}]*generatedAt/.test(src);
      expect(bad, f).toBe(false);
    }
  });
});
