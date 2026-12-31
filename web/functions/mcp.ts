// MCP végpont (https://webmcp.hu/mcp) — Cloudflare Pages Function, Streamable HTTP,
// állapot nélkül. Ugyanazokat az eszközöket adja, mint az oldal WebMCP-je
// (src/lib/tools.ts), ugyanabból a /katalogus.json-ból.
// ponytail: SDK nélküli, minimális JSON-RPC (nincs SSE, nincs session) — csak
// olvasó eszközökhöz elég; streamelés vagy szerveroldali értesítés kellene → @modelcontextprotocol/sdk.
import { TOOLS } from '../src/lib/tools';

export type Ctx = { request: Request; env: { ASSETS: { fetch(req: Request | string): Promise<Response> } } };
type Msg = { jsonrpc: '2.0'; id?: string | number | null; method?: string; params?: any };
type Server = {
  name: string;
  instructions: string;
  /** Minden eszköznek egyetlen szöveges paramétere van. */
  tools: { name: string; inputSchema: { properties: object; required?: string[] }; run(sites: any[], args: any): unknown }[];
};

const MAX_BODY_BYTES = 64 * 1024;
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const error = (id: Msg['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

export const onRequest = (ctx: Ctx): Promise<Response> => serve(ctx, {
  name: 'webmcp.hu',
  instructions: 'A webmcp.hu katalógusa: magyar weboldalak, amelyek WebMCP eszközt tesznek közzé. Ugyanezek az eszközök a webmcp.hu oldalain WebMCP-n is elérhetők.',
  tools: TOOLS,
});

export async function serve({ request, env }: Ctx, { name, instructions, tools }: Server): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405, headers: { ...CORS, Allow: 'POST, OPTIONS' } });

  // A Content-Length önmagában nem elég: chunkolt és hibásan címkézett törzset is mérünk.
  if (Number(request.headers.get('Content-Length')) > MAX_BODY_BYTES) {
    await request.body?.cancel().catch(() => {});
    return json(error(null, -32600, 'Request body too large'), 413);
  }
  const reader = request.body?.getReader();
  let msg: Msg;
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0, text = '';
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > MAX_BODY_BYTES) {
          await reader.cancel().catch(() => {});
          return json(error(null, -32600, 'Request body too large'), 413);
        }
        text += decoder.decode(value, { stream: true });
      }
    }
    msg = JSON.parse(text + decoder.decode());
  } catch {
    await reader?.cancel().catch(() => {});
    return json(error(null, -32700, 'Parse error'), 400);
  } finally {
    reader?.releaseLock();
  }
  const validId = msg?.id === undefined || msg.id === null ||
    (typeof msg.id === 'string' && msg.id.length <= 256) ||
    (typeof msg.id === 'number' && Number.isSafeInteger(msg.id));
  if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string' || msg.method.length > 128 || !validId ||
      (msg.params !== undefined && (!msg.params || typeof msg.params !== 'object' || Array.isArray(msg.params)))) {
    return json(error(null, -32600, 'Invalid Request'), 400);
  }
  // Értesítésre (id nélküli üzenet) nincs válasz.
  if (msg.id === undefined) return new Response(null, { status: 202, headers: CORS });

  const ok = (result: unknown) => json({ jsonrpc: '2.0', id: msg.id, result });
  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion;
      return ok({
        protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name, version: '1.0.0' },
        instructions,
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: tools.map(({ run, ...t }) => t) });
    case 'tools/call': {
      if (typeof msg.params?.name !== 'string' || msg.params.name.length > 128) {
        return json(error(msg.id, -32602, 'Invalid tool name'));
      }
      const tool = tools.find((t) => t.name === msg.params.name);
      if (!tool) return json(error(msg.id, -32602, `Ismeretlen eszköz: ${msg.params?.name}`));
      const args = msg.params?.arguments === undefined ? {} : msg.params.arguments;
      const field = Object.keys(tool.inputSchema.properties)[0]!;
      const limit = field === 'host' ? 253 : 2048;
      if (!args || typeof args !== 'object' || Array.isArray(args) ||
          (tool.inputSchema.required?.includes(field) && args[field] === undefined) ||
          (args[field] !== undefined && (typeof args[field] !== 'string' || args[field].length > limit))) {
        return json(error(msg.id, -32602, 'Invalid arguments'));
      }
      let sites: any[];
      try {
        const response = await env.ASSETS.fetch(new URL('/katalogus.json', request.url).href);
        if (!response.ok) throw new Error('Catalog unavailable');
        sites = (await response.json()).sites;
      } catch {
        return json(error(msg.id, -32603, 'Catalog unavailable'));
      }
      try {
        return ok({ content: [{ type: 'text', text: JSON.stringify(tool.run(sites, args)) }] });
      } catch (e) {
        return ok({ content: [{ type: 'text', text: (e as Error).message }], isError: true });
      }
    }
    default:
      return json(error(msg.id, -32601, `Ismeretlen metódus: ${msg.method}`));
  }
}
