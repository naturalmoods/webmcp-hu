// A snapshot beolvasása BUILD-IDŐBEN, fájlrendszerről. Szándékosan nem Vite-import:
// a snapshot a repo gyökerében van (web/ mellett), és így nem kell a Vite fs-allow
// listáját a projekt fölé engedni. Az adat statikus, futásidejű DB-hívás nincs.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

// A munkakönyvtárhoz képest, NEM `import.meta.url`-hez: buildkor ez a modul a
// `dist/.prerender/chunks/`-ba kerül, és onnan a relatív út a `web/`-en belülre
// mutatna. A CI felülírhatja a SNAPSHOT_DIR változóval.
export const DEFAULT_SNAPSHOT_DIR = process.env.SNAPSHOT_DIR ?? join(process.cwd(), '..', 'snapshot');
const SUPPORTED_VERSION = 1;

export type Tool = {
  name: string;
  title: string | null;
  description: string | null;
  inputSchema: unknown;
  annotations: unknown;
  pagePath: string;
  firstSeenAt: string;
  lastSeenAt: string;
  removedAt: string | null;
};

export type Site = {
  host: string;
  url: string;
  title: string | null;
  description: string | null;
  status: 'live' | 'gone' | 'submitted';
  kind: 'platform-adapter' | 'custom' | null;
  platform: string[];
  lang: string | null;
  surface: string | null;
  api: string | null;
  toolCount: number;
  firstHitAt: string | null;
  lastHitAt: string | null;
  lastProbeAt: string;
  source: string;
  tools?: Tool[];
};

export type Snapshot = {
  version: number;
  generatedAt: string;
  attribution: Record<string, unknown>;
  stats: {
    live: number;
    kinds: Record<string, number>;
    tools: { live: number; removed: number };
    surfaces: { surface: string; hosts: number; tools: number }[];
    platforms: { platform: string; domains: number; strong: number; adapter: number; mention: number }[];
    topTools: { name: string; sites: number }[];
    coverage: Record<string, number | Record<string, number>>;
    runs: Record<string, unknown>[];
  };
  sites: Site[];
};

export type SnapshotReader = {
  dir: string;
  requireSnapshot(): void;
  snapshot(): Snapshot;
  site(host: string): Site;
  allHosts(): string[];
};

/**
 * Olvasó egy adott snapshot-könyvtárhoz. Példányonként cache-el, így a
 * teszt-fixture-ök és az éles adat ugyanabban a folyamatban is használható.
 */
export function createSnapshotReader(dir: string): SnapshotReader {
  let cached: Snapshot | null = null;

  // A snapshot előfeltétele a buildnek. Ha hiányzik, a build itt álljon meg
  // érthető üzenettel — ne nyers ENOENT-tel, és ne csak éles deploykor.
  const requireSnapshot = (): void => {
    const index = join(dir, 'index.json');
    if (existsSync(index)) return;
    throw new Error(
      `Nincs snapshot: ${resolve(index)} nem létezik.\n` +
      `A build a repó gyökerében lévő snapshot/ könyvtárból olvas (web/ mellől).\n` +
      `Előállítás: cd prober && node bin/export.js — vagy add meg a SNAPSHOT_DIR ` +
      `környezeti változóval a snapshot helyét. Lásd snapshot/README.md.`
    );
  };

  return {
    dir,
    requireSnapshot,
    snapshot(): Snapshot {
      if (cached) return cached;
      requireSnapshot();
      const data = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as Snapshot;
      // A formátum a szerződés (snapshot/README.md). Törő verzió esetén a build
      // álljon meg, ne csendben rosszat rendereljen.
      if (data.version !== SUPPORTED_VERSION) {
        throw new Error(
          `snapshot/index.json verziója ${data.version}, ez a build ${SUPPORTED_VERSION}-et támogat. ` +
          `Lásd snapshot/README.md — a fogyasztót frissíteni kell.`
        );
      }
      cached = data;
      return data;
    },
    site(host: string): Site {
      return JSON.parse(readFileSync(join(dir, 'sites', `${host}.json`), 'utf8')) as Site;
    },
    allHosts(): string[] {
      requireSnapshot();
      return readdirSync(join(dir, 'sites'))
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.slice(0, -5));
    },
  };
}

/** A build alapértelmezett olvasója (SNAPSHOT_DIR, különben ../snapshot). */
export const defaultSnapshot: SnapshotReader = createSnapshotReader(DEFAULT_SNAPSHOT_DIR);

export const requireSnapshot = (): void => defaultSnapshot.requireSnapshot();
export const snapshot = (): Snapshot => defaultSnapshot.snapshot();
export const site = (host: string): Site => defaultSnapshot.site(host);
export const allHosts = (): string[] => defaultSnapshot.allHosts();

// Magyar dátum, óra nélkül — a mérés pontossága a nap szintjén releváns.
export function huDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${d.getFullYear()}. ${String(d.getMonth() + 1).padStart(2, '0')}. ${String(d.getDate()).padStart(2, '0')}.`;
}

/** Mérési idő Budapest időzónájában, percpontossággal. */
export function huDateTime(iso: string | null): string {
  if (!iso || !Number.isFinite(Date.parse(iso))) return 'nincs mérési adat';
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(iso));
}

export const huNum = (n: number): string => n.toLocaleString('hu-HU');
