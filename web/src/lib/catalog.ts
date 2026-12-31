// A KATALÓGUSRÉTEG: a megjelenítéshez szerkesztett metaadat, a nyers méréstől
// elválasztva.
//
//   snapshot/        — nyers mérési adat, gépi export, KÉZZEL NEM SZERKESZTJÜK
//   src/data/catalog.json — kurált katalógus: azonosság, aliasok, magyar tartalom
//
// A kettő itt találkozik. Egy katalógusbejegyzés egy *webhely*; egy webhelyhez
// több snapshot-rekord (`sources`) tartozhat, ha ugyanazt az oldalt több hostról
// is megmértük (pl. www és nem-www). A megjelenített darabszámok bejegyzést
// számolnak, nem rekordot.
//
// Alapszabály: publikálni csak azt publikáljuk, aminek van katalógusbejegyzése.
// Egy új snapshot-rekord tehát önmagában NEM jelenik meg ellenőrzött magyar
// webhelyként — előbb be kell kerülnie a katalógusba.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  createSnapshotReader,
  defaultSnapshot,
  type Site,
  type SnapshotReader,
  type Tool,
} from './snapshot.ts';
import { capabilitiesFromTools, type Capability } from './capabilities.ts';
import { readNativeAudit, verificationError, type NativeAudit, type NativeResult } from './native-audit.ts';

export const DEFAULT_CATALOG_FILE =
  process.env.CATALOG_FILE ?? join(process.cwd(), 'src', 'data', 'catalog.json');
const SUPPORTED_VERSION = 1;

/**
 * A katalógus teljes taxonómiája. Szándékosan szűkös: kevés, valóban hasznos
 * kategória. Bejegyzés csak ebből a listából kaphat kategóriát.
 */
/** A régi útvonal: már csak átirányítás (astro.config.mjs), a sitemapbe nem kerül. */
export const LEGACY_CATALOG_PATH = '/regiszter';

export const CATEGORIES = [
  'Autó és jármű',
  'Baba és gyermek',
  'Divat és kiegészítők',
  'Egészség és szépségápolás',
  'Elektronika és számítástechnika',
  'Élelmiszer és ital',
  'Játék, hobbi és ajándék',
  'Könyv és kiadó',
  'Kultúra és közösség',
  'Otthon, bútor és kert',
  'Szerszám és épületgépészet',
  'Szolgáltatás',
] as const;

export type Category = (typeof CATEGORIES)[number];

/** Az oldal célja, a témakörtől és a mért képességektől függetlenül. */
export const WEBSITE_TYPES = ['Webáruház', 'Híroldal', 'Blog és magazin', 'Szolgáltatói oldal', 'Közösségi oldal', 'Tudástár és katalógus', 'Esemény és helyszín'] as const;
export const websiteTypeLabel = (s: CatalogSite): string => s.curated.websiteType ?? 'Nincs besorolva';

/** Kisbetűsítés és ékezetlebontás — az összehasonlításokhoz. */
export const fold = (s: string): string =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Kézzel szerkesztett, kurált mezők. Mind hiányozhat — kitalálni nem szabad. */
export type Curated = {
  /** Megjelenítési név. Ha nincs, a host a név. */
  displayName: string | null;
  /** Rövid magyar leírás. */
  description: string | null;
  /** Egy kategória a katalógus szűkös taxonómiájából. */
  category: string | null;
  websiteType: string | null;
  /**
   * Magyar piaci relevancia: emberi megfogalmazás (`basis`) ÉS gépileg
   * ellenőrizhető bizonyítékkódok (`evidence`). A `.hu` végződés önmagában nem
   * bizonyíték, ezért nincs rá kód.
   *
   * Kódok: `lang:hu` (a mért oldal magyar nyelvet deklarál),
   * `text:<részlet>` (a részlet szerepel a mért címben vagy leírásban),
   * `host:<részlet>` (a részlet szerepel a kanonikus hostban).
   */
  huRelevance: { basis: string; evidence: string[] } | null;
  /** `published`: megjelenik. `review`: felülvizsgálandó, nem publikáljuk. */
  state: 'published' | 'review';
  /** Miért `review` — kötelező, ha az. */
  stateNote: string | null;
};

/** A bejegyzés nyers formája a catalog.json-ban. */
export type CatalogEntry = {
  host: string;
  aliases?: string[];
  aliasBasis?: string | null;
  sources?: string[];
} & Partial<Curated>;

export type CatalogFile = { version: number; entries: CatalogEntry[] };

/** A `sources` rekordokból összevont mérési nézet. Kurált mezőt nem tartalmaz. */
export type Measured = Omit<Site, 'tools'> & {
  /** Hány snapshot-rekordból állt össze. */
  sourceCount: number;
};

export type CatalogSite = {
  /** Kanonikus host — egyben a stabil azonosító és az URL-szegmens. */
  host: string;
  /** További hostok, amelyek erre a bejegyzésre mutatnak (régi URL-ek élnek). */
  aliases: string[];
  /** Mi alapján vontuk össze. */
  aliasBasis: string | null;
  /** A mérési bizonyítékot adó snapshot-rekordok hostjai. */
  sources: string[];
  curated: Curated;
  measured: Measured;
  /**
   * Képességek — NEM kézi adat: a mért, élő toolnevekből áll elő
   * (`capabilities.ts`). Kitalálni nem lehet, és nem jelenti, hogy kipróbáltuk.
   */
  capabilities: Capability[];
  verification: { checkedAt: string; browser: string; flags: string[] } | null;
};

const EMPTY_CURATED: Curated = {
  displayName: null,
  description: null,
  category: null,
  websiteType: null,
  huRelevance: null,
  state: 'published',
  stateNote: null,
};

/** A Shopify-boltok közös eszközeit leíró oldal. */
export const SHARED_TOOLS_PATH = '/shopify-webmcp-eszkozok/';
/** Ennyi Shopify-bolt azonos eszközétől közös: 5 egyforma adatlap még elfér. */
const SHARED_MIN_SITES = 5;
/** Két eszköz akkor azonos, ha a neve, a leírása és a sémája is az. */
export const toolKey = (t: Tool): string => JSON.stringify([t.name, t.description, t.inputSchema]);
export type SharedTool = { tool: Tool; siteCount: number };

export type CatalogApi = {
  catalogFile(): CatalogFile;
  validateCatalog(): string[];
  catalogSites(): CatalogSite[];
  publishedSites(): CatalogSite[];
  bySlug(): Map<string, { site: CatalogSite; isAlias: boolean }>;
  catalogSiteDetail(host: string): { site: CatalogSite; tools: Tool[] };
  catalogStats(): CatalogStats;
  sharedShopifyTools(): SharedTool[];
  aliasPaths(): string[];
  nonCanonicalPaths(): string[];
};

export type CatalogStats = {
  sites: number;
  tools: number;
  kinds: Record<string, number>;
  reviewed: number;
  uncoveredRecords: string[];
  /**
   * A legutolsó MÉRÉS ideje (a rekordok `lastProbeAt` maximuma) — nem az
   * exporté. A snapshot `generatedAt` mezője az adatexport ideje, ami később
   * van, és nem mérési dátum.
   */
  measuredAt: string | null;
  /** A natív ellenőrzés böngészője (pl. „Chromium 153.0.8010.12”). */
  browser: string | null;
  /** Kategória → publikált bejegyzések száma. */
  categories: { category: string; count: number }[];
};

/**
 * A `kind` mező becsületes olvasata. A prober egyetlen adapter-markert ismer
 * (`shopify-adapter`); ha azt nem látja, `custom`-ot ír. Ez tehát NEM azt
 * jelenti, hogy az oldal saját implementációt írt — csak azt, hogy nem
 * ismertünk fel platform-adaptert.
 */
export function kindLabel(kind: string | null): string {
  if (kind === 'platform-adapter') return 'felismert platform-adapter';
  if (kind === 'custom') return 'nem ismertünk fel platform-adaptert';
  return 'ismeretlen';
}

/**
 * Katalógus-példány adott fájlhoz és snapshothoz. A teszt-fixture-ök ezen
 * keresztül futnak, így ugyanabban a folyamatban több katalógus is vizsgálható.
 */
export function createCatalog(opts: { catalogPath?: string; reader?: SnapshotReader } = {}): CatalogApi {
  const catalogPath = opts.catalogPath ?? DEFAULT_CATALOG_FILE;
  const reader = opts.reader ?? defaultSnapshot;
  let cachedFile: CatalogFile | null = null;
  // A termelési katalógusban kötelező; a külön fájlos teszt-fixture nem élő mérés.
  const needsNativeAudit = resolve(catalogPath) === resolve(join(process.cwd(), 'src/data/catalog.json'));
  let nativeAudit: NativeAudit | null = null;
  function audit(): NativeAudit | null {
    if (!needsNativeAudit) return null;
    return nativeAudit ??= readNativeAudit(join(process.cwd(), 'src/data/native-audit.json'));
  }
  const nativeResult = (host: string): NativeResult | undefined => audit()?.results.find(r => r.host === host);
  function nativeTools(host: string, sources: string[]): Tool[] | null {
    const result = nativeResult(host);
    if (result?.status !== 'confirmed') return null;
    const historical = mergedTools(sources);
    return result.tools.map(t => ({
      name: t.name, title: null, description: t.description,
      inputSchema: t.inputSchema ?? null, annotations: t.annotations ?? null,
      pagePath: new URL(result.url).pathname,
      firstSeenAt: historical.get(t.name)?.firstSeenAt ?? result.checkedAt,
      lastSeenAt: result.checkedAt, removedAt: null,
    }));
  }

  function catalogFile(): CatalogFile {
    if (cachedFile) return cachedFile;
    let raw: string;
    try {
      raw = readFileSync(catalogPath, 'utf8');
    } catch {
      throw new Error(
        `Nincs katalógus: ${resolve(catalogPath)} nem olvasható.\n` +
        `Ez a kurált katalógus (aliasok, magyar tartalom). Helye a CATALOG_FILE ` +
        `környezeti változóval felülírható. Lásd web/README.md.`
      );
    }
    const data = JSON.parse(raw) as CatalogFile;
    if (data.version !== SUPPORTED_VERSION) {
      throw new Error(
        `catalog.json verziója ${data.version}, ez a build ${SUPPORTED_VERSION}-et támogat.`
      );
    }
    if (!Array.isArray(data.entries)) throw new Error('catalog.json: az `entries` nem lista.');
    cachedFile = data;
    return data;
  }

  /** Formai ellenőrzés. Hibalista, nem kivétel — a hívó dönt, mit tesz vele. */
  /** Egy bizonyítékkód ellenőrzése a mért adat ellen. Hibaszöveg vagy null. */
  function checkEvidence(code: string, m: Site, host: string): string | null {
    if (code === 'lang:hu') {
      return (m.lang ?? '').toLowerCase().startsWith('hu')
        ? null
        : `a \`lang:hu\` bizonyíték nem áll: a mért lang "${m.lang}"`;
    }
    if (code.startsWith('text:')) {
      const needle = fold(code.slice('text:'.length));
      if (!needle) return 'üres `text:` bizonyíték';
      return fold(`${m.title ?? ''} ${m.description ?? ''}`).includes(needle)
        ? null
        : `a \`${code}\` bizonyíték nem áll: nincs a mért címben vagy leírásban`;
    }
    if (code.startsWith('host:')) {
      const needle = fold(code.slice('host:'.length));
      if (!needle) return 'üres `host:` bizonyíték';
      return fold(host).includes(needle)
        ? null
        : `a \`${code}\` bizonyíték nem áll: nincs a hostban`;
    }
    return `ismeretlen bizonyítékkód: ${code}`;
  }

  function validateCatalog(): string[] {
    const { entries } = catalogFile();
    const snapByHost = new Map(reader.snapshot().sites.map((s) => [s.host, s]));
    const snapHosts = new Set(snapByHost.keys());
    const errors: string[] = [];
    const seenHost = new Map<string, number>();
    const seenAlias = new Map<string, string>();

    entries.forEach((e, i) => {
      const at = `entries[${i}]`;
      if (!e.host || typeof e.host !== 'string') {
        errors.push(`${at}: hiányzó vagy nem szöveges \`host\``);
        return;
      }
      if (seenHost.has(e.host)) errors.push(`${at}: duplikált host: ${e.host}`);
      seenHost.set(e.host, i);

      const sources = e.sources?.length ? e.sources : [e.host];
      if (!sources.includes(e.host)) {
        // Ez az invariáns: minden katalógusoldal mögött van tényleges mérés a
        // saját hostján. Így nem publikálunk olyan hostot, amit nem mértünk.
        errors.push(`${at} (${e.host}): a kanonikus host nem szerepel a \`sources\` között`);
      }
      for (const s of sources) {
        if (!snapHosts.has(s)) {
          errors.push(
            `${at} (${e.host}): a \`sources\` eleme nincs a snapshotban: ${s} — ` +
            `elavult bejegyzés, javítsd vagy vedd ki`
          );
        }
      }
      for (const a of e.aliases ?? []) {
        if (a === e.host) errors.push(`${at} (${e.host}): az alias azonos a hosttal`);
        const prev = seenAlias.get(a);
        if (prev) errors.push(`${at}: a(z) ${a} alias már a(z) ${prev} bejegyzésé`);
        seenAlias.set(a, e.host);
      }
      if ((e.aliases?.length ?? 0) > 0 && !e.aliasBasis) {
        errors.push(`${at} (${e.host}): van aliasa, de nincs \`aliasBasis\``);
      }
      if (e.state === 'review' && !e.stateNote) {
        errors.push(`${at} (${e.host}): \`review\` állapot \`stateNote\` nélkül`);
      }
      if (e.state && e.state !== 'review' && e.state !== 'published') {
        errors.push(`${at} (${e.host}): ismeretlen \`state\`: ${e.state}`);
      }
      if (e.huRelevance && !e.huRelevance.basis) {
        errors.push(`${at} (${e.host}): \`huRelevance\` \`basis\` nélkül`);
      }

      // A PUBLIKÁLÁS tartalmi feltételei. Ami ezeket nem teljesíti, az nem
      // kaphat kitalált tartalmat: `review` állapotba kell tenni, indoklással.
      const state = e.state ?? 'published';
      if (state === 'published') {
        if (needsNativeAudit) {
          const problem = verificationError(nativeResult(e.host), [e.host, ...(e.aliases ?? [])]);
          if (problem) errors.push(`${at} (${e.host}): ${problem}; publikálás előtt natív újramérés szükséges`);
        }
        const measured = snapByHost.get(e.host);
        if (!e.displayName) errors.push(`${at} (${e.host}): publikált, de nincs \`displayName\``);
        if (!e.description) errors.push(`${at} (${e.host}): publikált, de nincs magyar \`description\``);
        if (e.websiteType != null && !(WEBSITE_TYPES as readonly string[]).includes(e.websiteType)) {
          errors.push(`${at} (${e.host}): érvénytelen oldaltípus: ${e.websiteType}`);
        }
        if (!e.category) {
          errors.push(`${at} (${e.host}): publikált, de nincs \`category\``);
        } else if (!(CATEGORIES as readonly string[]).includes(e.category)) {
          errors.push(`${at} (${e.host}): érvénytelen kategória: ${e.category}`);
        }
        if (!e.huRelevance?.evidence?.length) {
          errors.push(`${at} (${e.host}): publikált, de nincs \`huRelevance.evidence\``);
        } else if (measured) {
          for (const code of e.huRelevance.evidence) {
            const problem = checkEvidence(code, measured, e.host);
            if (problem) errors.push(`${at} (${e.host}): ${problem}`);
          }
        }
        // A megjelenítési név ne legyen kitalált: minden érdemi szava szerepeljen
        // a mért oldalcímben, a mért leírásban vagy a hostban.
        if (e.displayName && measured) {
          const hay = fold(`${measured.title ?? ''} ${measured.description ?? ''} ${e.host}`);
          const unknown = e.displayName
            .split(/[^\p{L}\p{N}]+/u)
            .filter((w) => w.length >= 4)
            .filter((w) => !hay.includes(fold(w)));
          if (unknown.length) {
            errors.push(
              `${at} (${e.host}): a \`displayName\` nem vezethető vissza a mért adatra: ` +
              unknown.join(', ')
            );
          }
        }
      }
    });

    for (const [alias, owner] of seenAlias) {
      if (seenHost.has(alias)) {
        errors.push(`a(z) ${alias} egyszerre kanonikus host és a(z) ${owner} aliasa`);
      }
    }
    return errors;
  }

  const minIso = (a: string | null, b: string | null): string | null =>
    a && b ? (a < b ? a : b) : (a ?? b);
  const maxIso = (a: string | null, b: string | null): string | null =>
    a && b ? (a > b ? a : b) : (a ?? b);

  /**
   * A `sources` rekordok összevonása. Mérési bizonyítékot nem veszítünk:
   * a legkorábbi észlelés és a legutolsó mérés a források szélső értéke.
   */
  function mergeMeasured(canonical: string, sources: string[]): Measured {
    const snap = reader.snapshot();
    const byHost = new Map(snap.sites.map((s) => [s.host, s]));
    const records = sources.map((h) => byHost.get(h)).filter((s): s is Site => !!s);
    if (records.length === 0) {
      throw new Error(`${canonical}: egyetlen \`sources\` rekord sincs a snapshotban`);
    }
    // Skalár mezők a kanonikus host rekordjából — az invariáns miatt ez létezik.
    const primary = records.find((r) => r.host === canonical) ?? records[0]!;
    return {
      ...primary,
      host: canonical,
      // Élő, ha bármelyik forrás élő: ugyanarról a webhelyről van szó.
      status: records.some((r) => r.status === 'live') ? 'live' : primary.status,
      toolCount: liveToolNames(sources).size,
      firstHitAt: records.map((r) => r.firstHitAt).reduce(minIso, null),
      lastHitAt: records.map((r) => r.lastHitAt).reduce(maxIso, null),
      lastProbeAt: records.map((r) => r.lastProbeAt as string | null).reduce(maxIso, null) ?? primary.lastProbeAt,
      sourceCount: records.length,
    };
  }

  const toolCache = new Map<string, Map<string, Tool>>();

  /** A források tooljainak uniója, name szerint; a dátumok itt is szélső értékek. */
  function mergedTools(sources: string[]): Map<string, Tool> {
    const key = sources.join('|');
    const hit = toolCache.get(key);
    if (hit) return hit;
    const out = new Map<string, Tool>();
    for (const host of sources) {
      for (const t of reader.site(host).tools ?? []) {
        const prev = out.get(t.name);
        if (!prev) {
          out.set(t.name, { ...t });
          continue;
        }
        out.set(t.name, {
          ...prev,
          title: prev.title ?? t.title,
          description: prev.description ?? t.description,
          inputSchema: prev.inputSchema ?? t.inputSchema,
          annotations: prev.annotations ?? t.annotations,
          firstSeenAt: minIso(prev.firstSeenAt, t.firstSeenAt) ?? prev.firstSeenAt,
          lastSeenAt: maxIso(prev.lastSeenAt, t.lastSeenAt) ?? prev.lastSeenAt,
          // Csak akkor eltávolított, ha EGYIK forrásban sem élő.
          removedAt: prev.removedAt && t.removedAt ? maxIso(prev.removedAt, t.removedAt) : null,
        });
      }
    }
    toolCache.set(key, out);
    return out;
  }

  function liveToolNames(sources: string[]): Set<string> {
    const names = new Set<string>();
    for (const [name, t] of mergedTools(sources)) if (!t.removedAt) names.add(name);
    return names;
  }

  let cachedSites: CatalogSite[] | null = null;

  /** Minden katalógusbejegyzés (a `review` állapotúak is), kanonikus host szerint. */
  function catalogSites(): CatalogSite[] {
    if (cachedSites) return cachedSites;
    const errors = validateCatalog();
    if (errors.length) {
      throw new Error(
        `A katalógus ${errors.length} hibát tartalmaz — a build nem folytatódik:\n  - ` +
        errors.join('\n  - ')
      );
    }
    cachedSites = catalogFile().entries.map((e) => {
      const sources = e.sources?.length ? e.sources : [e.host];
      const result = nativeResult(e.host);
      const verified = result?.status === 'confirmed' ? result : null;
      const measured = mergeMeasured(e.host, sources);
      return {
        host: e.host,
        aliases: [...(e.aliases ?? [])],
        aliasBasis: e.aliasBasis ?? null,
        sources,
        curated: {
          ...EMPTY_CURATED,
          displayName: e.displayName ?? null,
          description: e.description ?? null,
          category: e.category ?? null,
          websiteType: e.websiteType ?? null,
          huRelevance: e.huRelevance ?? null,
          state: e.state ?? 'published',
          stateNote: e.stateNote ?? null,
        },
        measured: verified ? {
          ...measured, url: verified.url, toolCount: verified.tools.length,
          lastProbeAt: verified.checkedAt, lastHitAt: verified.checkedAt,
          surface: 'document.modelContext', api: 'native-cdp', status: 'live' as const,
        } : measured,
        capabilities: capabilitiesFromTools(verified ? verified.tools.map(t => t.name) : [...liveToolNames(sources)]),
        verification: verified ? { checkedAt: verified.checkedAt, browser: audit()!.browser, flags: audit()!.flags } : null,
      };
    });
    return cachedSites;
  }

  /** Ami tényleg kimegy a felületre. Semleges, determinisztikus névsorrend. */
  function publishedSites(): CatalogSite[] {
    return catalogSites()
      .filter((s) => s.curated.state === 'published')
      .sort((a, b) => displayNameOf(a).localeCompare(displayNameOf(b), 'hu'));
  }

  const displayNameOf = (s: CatalogSite): string => s.curated.displayName ?? s.host;

  /**
   * host → bejegyzés, kanonikus hostra és aliasra is. Csak a PUBLIKÁLT
   * bejegyzések: felülvizsgálandó (`review`) bejegyzésnek nincs oldala, és nincs
   * oldala a katalógusban nem szereplő snapshot-rekordnak sem.
   */
  function bySlug(): Map<string, { site: CatalogSite; isAlias: boolean }> {
    const map = new Map<string, { site: CatalogSite; isAlias: boolean }>();
    for (const s of publishedSites()) {
      map.set(s.host, { site: s, isAlias: false });
      for (const a of s.aliases) map.set(a, { site: s, isAlias: true });
    }
    return map;
  }

  /** Egy bejegyzés a toolokkal együtt — az adatlaphoz. */
  function catalogSiteDetail(host: string): { site: CatalogSite; tools: Tool[] } {
    const entry = catalogSites().find((s) => s.host === host);
    if (!entry) throw new Error(`Nincs katalógusbejegyzés: ${host}`);
    const tools = (nativeTools(entry.host, entry.sources) ?? [...mergedTools(entry.sources).values()]).sort((a, b) => a.name.localeCompare(b.name));
    return { site: entry, tools };
  }

  let cachedShared: SharedTool[] | null = null;

  /**
   * A mérésből számolt közös eszközök, névenként a leggyakoribb változat.
   * Nem kézi lista, így a heti mérés után sem marad elavult.
   */
  function sharedShopifyTools(): SharedTool[] {
    if (cachedShared) return cachedShared;
    const variants = new Map<string, { tool: Tool; shopify: number; siteCount: number }>();
    for (const s of publishedSites()) {
      for (const tool of catalogSiteDetail(s.host).tools) {
        if (tool.removedAt) continue;
        const key = toolKey(tool);
        const v = variants.get(key) ?? { tool, shopify: 0, siteCount: 0 };
        v.siteCount++;
        if (s.measured.platform.includes('shopify')) v.shopify++;
        variants.set(key, v);
      }
    }
    const byName = new Map<string, SharedTool>();
    for (const { tool, shopify, siteCount } of [...variants.values()].sort((a, b) => b.shopify - a.shopify)) {
      if (shopify >= SHARED_MIN_SITES && !byName.has(tool.name)) byName.set(tool.name, { tool, siteCount });
    }
    cachedShared = [...byName.values()].sort((a, b) => a.tool.name.localeCompare(b.tool.name));
    return cachedShared;
  }

  /** Deduplikált, publikált halmazra vonatkozó számok — ezeket mutatjuk kint. */
  function catalogStats(): CatalogStats {
    const pub = publishedSites();
    const kinds: Record<string, number> = {};
    const catCounts = new Map<string, number>();
    let tools = 0;
    let measuredAt: string | null = null;
    for (const s of pub) {
      tools += s.measured.toolCount;
      const k = s.measured.kind ?? 'ismeretlen';
      kinds[k] = (kinds[k] ?? 0) + 1;
      measuredAt = maxIso(measuredAt, s.measured.lastProbeAt ?? null);
      if (s.curated.category) {
        catCounts.set(s.curated.category, (catCounts.get(s.curated.category) ?? 0) + 1);
      }
    }
    const covered = new Set<string>();
    for (const s of catalogSites()) for (const src of s.sources) covered.add(src);
    return {
      sites: pub.length,
      tools,
      kinds,
      reviewed: catalogSites().length - pub.length,
      uncoveredRecords: reader.snapshot().sites.map((s) => s.host).filter((h) => !covered.has(h)).sort(),
      measuredAt,
      browser: audit()?.browser ?? null,
      // A kategórialista sorrendje a definíció sorrendje: determinisztikus, és
      // nem rangsorol darabszám szerint.
      categories: CATEGORIES.filter((c) => catCounts.has(c)).map((c) => ({
        category: c,
        count: catCounts.get(c)!,
      })),
    };
  }

  /** Az alias-adatlapok útvonalai. */
  function aliasPaths(): string[] {
    return publishedSites().flatMap((s) => s.aliases.map((a) => `/info/${a}`));
  }

  /**
   * A sitemapból kizárandó, nem kanonikus útvonalak: az alias-adatlapok és a
   * `/regiszter` átirányítás. Ezek élnek, csak nem indexelhető duplikációk.
   */
  function nonCanonicalPaths(): string[] {
    return [...aliasPaths(), LEGACY_CATALOG_PATH];
  }

  return {
    catalogFile,
    validateCatalog,
    catalogSites,
    publishedSites,
    bySlug,
    catalogSiteDetail,
    catalogStats,
    sharedShopifyTools,
    aliasPaths,
    nonCanonicalPaths,
  };
}

/** Segédfüggvény fixture-höz: katalógus + snapshot könyvtár egy lépésben. */
export const catalogFrom = (catalogPath: string, snapshotDir: string): CatalogApi =>
  createCatalog({ catalogPath, reader: createSnapshotReader(snapshotDir) });

/** A build alapértelmezett példánya. */
export const defaultCatalog: CatalogApi = createCatalog();

export const catalogFile = (): CatalogFile => defaultCatalog.catalogFile();
export const validateCatalog = (): string[] => defaultCatalog.validateCatalog();
export const catalogSites = (): CatalogSite[] => defaultCatalog.catalogSites();
export const publishedSites = (): CatalogSite[] => defaultCatalog.publishedSites();
export const bySlug = () => defaultCatalog.bySlug();
export const catalogSiteDetail = (host: string) => defaultCatalog.catalogSiteDetail(host);
export const catalogStats = (): CatalogStats => defaultCatalog.catalogStats();
export const sharedShopifyTools = (): SharedTool[] => defaultCatalog.sharedShopifyTools();
export const aliasPaths = (): string[] => defaultCatalog.aliasPaths();
export const nonCanonicalPaths = (): string[] => defaultCatalog.nonCanonicalPaths();

/** Megjelenítési név: kurált név, különben a host. */
export const displayName = (s: CatalogSite): string => s.curated.displayName ?? s.host;
