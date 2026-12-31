import { test, expect } from '@playwright/test';
import { onRequest } from '../functions/mcp';

const LIMIT = 64 * 1024;
const env = { ASSETS: { fetch: async () => new Response(JSON.stringify({ sites: [] })) } };
const send = (body: string, headers?: HeadersInit) => onRequest({
  request: new Request('https://webmcp.hu/mcp', { method: 'POST', body, headers }), env,
});
const ping = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });

test('MCP: bájtkorlát Content-Length nélkül és határértéken', async () => {
  expect((await send(ping + ' '.repeat(LIMIT - ping.length))).status).toBe(200);
  expect((await send(ping + ' '.repeat(LIMIT - ping.length + 1))).status).toBe(413);
  expect((await send(ping, { 'Content-Length': String(LIMIT + 1) })).status).toBe(413);
  // Nem karakterkorlát: egy magyar karakter több UTF-8 bájtot foglal.
  expect((await send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { text: 'ő'.repeat(LIMIT / 2) } }))).status).toBe(413);
});

test('MCP: túlméretes chunkolt törzsnél megszakítja az olvasást', async () => {
  let canceled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) { controller.enqueue(new Uint8Array(32768)); },
    cancel() { canceled = true; },
  });
  const request = new Request('https://webmcp.hu/mcp', { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
  expect((await onRequest({ request, env })).status).toBe(413);
  expect(canceled).toBe(true);
});

test('MCP: hibás JSON, azonosító, params és tool-argumentum elutasítva', async () => {
  expect((await send('{')).status).toBe(400);
  for (const extra of [{ id: {} }, { id: 'x'.repeat(257) }, { params: [] }, { params: null }]) {
    expect((await send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', ...extra }))).status).toBe(400);
  }
  for (const args of [null, true, 1, [], 'text', { query: {} }, { query: 'x'.repeat(2049) }]) {
    const response = await send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_webmcp_sites', arguments: args } }));
    expect((await response.json()).error.code).toBe(-32602);
  }
  for (const name of [null, { toString: null, valueOf: null }, 'x'.repeat(129)]) {
    const response = await send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name } }));
    expect((await response.json()).error.code).toBe(-32602);
  }
  const missingHost = await send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_webmcp_site', arguments: {} } }));
  expect((await missingHost.json()).error.code).toBe(-32602);
  const response = await send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_webmcp_sites', arguments: { query: 'bolt' } } }));
  expect((await response.json()).result.content).toHaveLength(1);
  expect(response.headers.get('Access-Control-Allow-Methods')).toBe('POST, OPTIONS');
  expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(response.headers.get('Cache-Control')).toBe('no-store');
});
