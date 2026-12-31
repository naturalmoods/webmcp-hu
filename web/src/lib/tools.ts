// Az oldal saját eszközei — EGY helyen, hogy a böngészős WebMCP (Base.astro) és
// az MCP végpont (functions/mcp.ts) ne csúszhasson el. Mindkettő a buildkor
// készült /katalogus.json-ból dolgozik.

export type Site = {
  host: string;
  aliases?: string[];
  name: string;
  description: string | null;
  category: string | null;
  websiteType: string;
  url: string;
  datasheet: string;
  tools: { name: string; description: string | null }[];
};

export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** „https://www.pelda.hu/akarmi” → „pelda.hu” */
export const bareHost = (s: string) => s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');

export const TOOLS = [
  {
    name: 'search_webmcp_sites',
    description: 'Keresés a webmcp.hu katalógusában: magyar weboldalak, amelyek WebMCP eszközt tesznek közzé. Üres keresés esetén mindet visszaadja.',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Név, domain, kategória, leírás vagy toolnév részlete.' } } },
    annotations: { readOnlyHint: true },
    run(sites: Site[], { query = '' }: { query?: string }) {
      const terms = fold(String(query).trim()).split(/\s+/).filter(Boolean);
      return sites
        .filter((s) => {
          if (!terms.length) return true;
          const hay = fold([s.host, ...(s.aliases ?? []), s.name, s.description, s.category, s.websiteType, ...s.tools.map((t) => t.name)].join(' '));
          return terms.every((term) => hay.includes(term));
        })
        .map(({ tools, ...s }) => ({ ...s, toolCount: tools.length }));
    },
  },
  {
    name: 'get_webmcp_site',
    description: 'Egy katalógusbeli oldal adatai és az ott mért WebMCP eszközök listája.',
    inputSchema: { type: 'object', properties: { host: { type: 'string', description: 'A domain, pl. afterhours.hu' } }, required: ['host'] },
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    run(sites: Site[], { host = '' }: { host?: string }) {
      const h = bareHost(String(host));
      const site = sites.find((s) => [s.host, ...(s.aliases ?? [])].some((candidate) => candidate.replace(/^www\./, '') === h));
      if (!site) throw new Error(`Nincs ilyen oldal a katalógusban: ${h}`);
      return site;
    },
  },
];
