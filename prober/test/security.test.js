'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { Readable } = require('node:stream');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { isPublicAddress, publicUrl, publicLookup } = require('../src/network');
const { startBrowserProxy, BROWSER_NETWORK_ARGS } = require('../src/browser-proxy');
const { chromium } = require('playwright');
const { get, agents } = require('../src/httpx');
const { dedupe } = require('../src/probe');
const { checkRobots } = require('../src/robots');
const { csvEsc } = require('../src/csv');
const { SqliteSink } = require('../src/sinks/sqlite');

function mockResponse(t, module, status, headers, body = '') {
  const calls = [];
  t.mock.method(module, 'request', options => {
    calls.push(options);
    const req = new EventEmitter();
    req.destroy = () => {};
    req.end = () => queueMicrotask(() => {
      const res = Readable.from([Buffer.from(body)]);
      res.statusCode = status;
      res.headers = headers;
      req.emit('response', res);
    });
    return req;
  });
  return calls;
}

test('SSRF: IPv4, IPv6, mapped IPv4 és szokatlan IP-URL is tiltott', async () => {
  for (const ip of ['0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254',
    '172.16.0.1', '192.168.1.1', '192.0.2.1', '198.18.0.1', '224.0.0.1', '255.255.255.255',
    '::', '::1', '::ffff:127.0.0.1', 'fc00::1', 'fe80::1', '2001:db8::1', '2002:7f00:1::', '3fff::1']) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  for (const ip of ['1.1.1.1', '8.8.8.8', '2606:4700:4700::1111', '2001:4860:4860::8888']) {
    assert.equal(isPublicAddress(ip), true, ip);
  }
  for (const url of ['http://127.0.0.1/', 'http://2130706433/', 'http://0x7f000001/',
    'http://[::1]/', 'file:///etc/passwd', 'https://user:password@example.hu/']) {
    assert.throws(() => publicUrl(url));
  }
  for (const url of ['http://127.0.0.1/', 'file://private.hu/etc/passwd', 'not a URL']) {
    assert.equal((await checkRobots(url, { respectRobots: false })).allowed, false);
  }
  assert.equal((await get('http://127.0.0.1/')).error, 'SSRF_BLOCKED');
  assert.equal((await get('https://safe.example/', { lookup: (_, __, cb) => cb(null, '127.0.0.1', 4) })).error, 'SSRF_BLOCKED');
  await new Promise(resolve => publicLookup((_, __, cb) => cb(null, [
    { address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 },
  ]))('safe.example', { all: true }, error => { assert.equal(error.code, 'SSRF_BLOCKED'); resolve(); }));
});

test('átirányítás célja is ellenőrzött: belső címre nincs második kérés', async t => {
  const calls = mockResponse(t, http, 302, { location: 'http://169.254.169.254/latest/meta-data/' });
  assert.equal((await get('http://safe.example/')).error, 'SSRF_BLOCKED');
  assert.equal(calls.length, 1);
});

test('a HTTPS-kliens nem kapcsolja ki a tanúsítványellenőrzést', async t => {
  const calls = mockResponse(t, https, 200, {}, 'synthetic');
  assert.equal((await get('https://safe.example/')).text, 'synthetic');
  assert.equal(calls[0].rejectUnauthorized, true);
  assert.equal(agents.https.options.rejectUnauthorized, true);
});

test('a böngésző proxyja HTTP és CONNECT esetén is tiltja a belső IP-t', async t => {
  const proxy = await startBrowserProxy((_, __, cb) => cb(null, '127.0.0.1', 4));
  t.after(() => proxy.close());
  const port = new URL(proxy.server).port;
  for (const target of ['http://127.0.0.1/', 'http://safe.example/']) {
    const status = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: target }, res => { res.resume(); resolve(res.statusCode); }).on('error', reject);
    });
    assert.ok(status >= 400);
  }
  for (const target of ['127.0.0.1:443', '[::1]:443', 'safe.example:443']) {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.setEncoding('utf8');
    await once(socket, 'connect');
    socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
    const [response] = await once(socket, 'data');
    assert.match(response, /^HTTP\/1.1 403/);
    socket.destroy();
  }
});

test('CONNECT DNS-pinning: a socket az ellenőrzött IP-t kapja, nem a hostnevet', async t => {
  const upstream = http.createServer((_, res) => res.end('synthetic-public-response'));
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => new Promise(resolve => upstream.close(resolve)));
  const connect = net.connect;
  let calls = 0;
  t.mock.method(net, 'connect', options => {
    if (options.host === '8.8.8.8') {
      calls++;
      assert.equal(options.family, 4);
      return connect({ ...options, host: '127.0.0.1', port: upstream.address().port });
    }
    return connect(options);
  });
  const proxy = await startBrowserProxy((_, __, cb) => cb(null, '8.8.8.8', 4));
  t.after(() => proxy.close());
  const socket = net.connect({ host: '127.0.0.1', port: new URL(proxy.server).port });
  t.after(() => socket.destroy());
  socket.setEncoding('utf8');
  await once(socket, 'connect');
  socket.write('CONNECT safe.example:443 HTTP/1.1\r\nHost: safe.example:443\r\n\r\n');
  const [response] = await once(socket, 'data');
  assert.match(response, /^HTTP\/1.1 200/);
  socket.write('GET / HTTP/1.1\r\nHost: safe.example\r\nConnection: close\r\n\r\n');
  let body = '';
  for await (const chunk of socket) body += chunk;
  assert.match(body, /synthetic-public-response/);
  assert.equal(calls, 1);
});

test('Chromium: sandbox mellett sincs loopback-bypass, iframe-ből sem', async t => {
  let requests = 0;
  const internal = http.createServer((_, res) => { requests++; res.end('private'); });
  internal.listen(0, '127.0.0.1');
  await once(internal, 'listening');
  const proxy = await startBrowserProxy();
  let browser;
  t.after(async () => {
    await browser?.close();
    await proxy.close();
    await new Promise(resolve => internal.close(resolve));
  });
  browser = await chromium.launch({ chromiumSandbox: true, proxy: { server: proxy.server }, args: BROWSER_NETWORK_ARGS });
  const context = await browser.newContext();
  const privateUrl = `http://127.0.0.1:${internal.address().port}/`;
  await context.route('http://safe.example/**', route => route.fulfill({ contentType: 'text/html', body: `<iframe src="${privateUrl}"></iframe>` }));
  const page = await context.newPage();
  const response = await page.goto(privateUrl).catch(() => null);
  assert.notEqual(response?.status(), 200);
  await page.goto('http://safe.example/', { waitUntil: 'networkidle' });
  assert.equal(requests, 0);
});

test('hibás tool-metaadat nem dönti el a batch-et és nem törli a régi toolt', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webmcp-security-'));
  const sink = new SqliteSink(path.join(dir, 'test.sqlite'));
  t.after(() => { sink.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const result = (host, description = 'valid') => ({ host, url: `https://${host}/`, status: 'live', tools: [{ name: 'x', description }] });
  sink.startRun({ runId: 'r1', tier: 'T' });
  sink.write({ runId: 'r1', tier: 'T', batchSeq: 0, results: [result('bad.hu')] });
  const written = sink.write({ runId: 'r1', tier: 'T', batchSeq: 1, results: [result('good.hu'), result('bad.hu', { invalid: true })] });
  assert.equal(written.counters.hits, 1);
  assert.equal(written.counters.errors, 1);
  assert.equal(sink.allSites().length, 2);
  assert.equal(sink.allTools().find(t => t.host === 'bad.hu').removed_at, null);
  for (const tools of [null, {}, [{ name: 'x', description: {} }], [{ name: 'x', title: 1 }],
    [{ name: 'x', inputSchema: [] }], [{ name: 'x', description: 'x'.repeat(10001) }], Array(513).fill({ name: 'x' })]) {
    assert.throws(() => dedupe(tools));
  }
  assert.equal(dedupe([{ name: 'x' }, { name: 'x' }])[0].rawCount, 2);
});

test('a shim túlcsordulást jelez, nem ad vissza megtévesztő részleges listát', () => {
  const context = { document: {}, navigator: {}, window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../shim.js'), 'utf8'), context);
  for (let i = 0; i < 513; i++) context.document.modelContext.registerTool({ name: `tool_${i}` });
  assert.throws(() => context.window.__WEBMCP_PROBE__(), /incomplete capture/);
});

test('a shim a deklaratív <form toolname> eszközöket is visszaadja', () => {
  const form = (attrs) => ({ getAttribute: (k) => attrs[k] ?? null });
  const forms = [form({ toolname: 'search_site', tooldescription: 'Keresés' })];
  const context = { document: { querySelectorAll: (sel) => (sel === 'form[toolname]' ? forms : []) }, navigator: {}, window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../shim.js'), 'utf8'), context);
  context.document.modelContext.registerTool({ name: 'imperative', description: 'x' });
  const tools = JSON.parse(JSON.stringify(context.window.__WEBMCP_PROBE__()));
  assert.deepEqual(tools.map((t) => [t.name, t.api]), [['imperative', 'registerTool'], ['search_site', 'declarative']]);
  assert.equal(tools[1].description, 'Keresés');
});

test('CSV: képletek semlegesítve, CR/LF és idézőjelek helyesen escape-elve', () => {
  for (const value of ['=1+1', '+1', '-1', '@SUM(A1)', ' \t=1+1']) assert.ok(csvEsc(value).startsWith("'"));
  assert.equal(csvEsc('a,b"c'), '"a,b""c"');
  assert.equal(csvEsc('a\rb'), '"a\rb"');
  assert.equal(csvEsc(-1), '-1');
  assert.equal(csvEsc(null), '');
  assert.equal(csvEsc('ordinary'), 'ordinary');
});

test('httpx: gzip bomba nem haladja meg a méretkorlátot', async t => {
  const zlib = require('node:zlib');
  const bomb = zlib.gzipSync(Buffer.alloc(2 * 1024 * 1024, 65));
  t.mock.method(http, 'request', () => {
    const req = new EventEmitter();
    req.destroy = () => {};
    req.end = () => queueMicrotask(() => {
      const res = Readable.from([bomb]);
      res.statusCode = 200;
      res.headers = { 'content-encoding': 'gzip' };
      res.destroy = () => {};
      req.emit('response', res);
    });
    return req;
  });
  const result = await get('http://safe.example/', { cap: 2048 });
  assert.ok(result.truncated || result.error === 'decompress');
  assert.ok(!result.text || result.text.length < 100 * 1024);
});

test('robots.txt: ReDoS-mentes lineáris útvonal-illesztés és $ horgony', () => {
  const { parseRobots, isAllowed } = require('../src/robots');
  const evil = 'User-agent: *\nDisallow: /' + 'a*'.repeat(60) + 'b\n';
  const parsed = parseRobots(evil);
  const t0 = Date.now();
  assert.equal(isAllowed(parsed, '/' + 'a'.repeat(120) + 'c'), true);
  assert.ok(Date.now() - t0 < 200, 'ReDoS: túl lassú illesztés');

  const anchored = parseRobots('User-agent: *\nDisallow: /a*b$\nAllow: /a*bc$\n');
  assert.equal(isAllowed(anchored, '/axxb'), false);
  assert.equal(isAllowed(anchored, '/a'), true);
  assert.equal(isAllowed(anchored, '/axxbc'), true);
});
