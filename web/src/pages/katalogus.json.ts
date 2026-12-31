// A katalógus gépi nézete: ebből dolgozik az oldal saját WebMCP-eszköze
// (Base.astro), és bárki más is letöltheti. Csak publikált bejegyzés kerül bele.
import { catalogSiteDetail, displayName, publishedSites, websiteTypeLabel } from '../lib/catalog';
import type { Site } from '../lib/tools';

export function GET() {
  const sites: Site[] = publishedSites().map((s) => ({
    host: s.host,
    ...(s.aliases.length ? { aliases: s.aliases } : {}),
    name: displayName(s),
    description: s.curated.description,
    category: s.curated.category,
    websiteType: websiteTypeLabel(s),
    url: s.measured.url,
    datasheet: `https://webmcp.hu/info/${s.host}/`,
    tools: catalogSiteDetail(s.host)
      .tools.filter((t) => !t.removedAt)
      .map((t) => ({ name: t.name, description: t.description })),
  }));
  return new Response(JSON.stringify({ sites }), { headers: { 'Content-Type': 'application/json' } });
}
