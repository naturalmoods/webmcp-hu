import { chromium } from '@playwright/test';
import { createRequire } from 'node:module';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { isApprovedUrl, pickInitialUrl, retryEntries } from './native-audit-policy.mjs';
const require = createRequire(import.meta.url);
const { checkRobots } = require('../../prober/src/robots.js');
const { startBrowserProxy, BROWSER_NETWORK_ARGS } = require('../../prober/src/browser-proxy.js');
const root = new URL('../../', import.meta.url);
const recheckHost = process.argv.find(a => a.startsWith('--recheck-host='))?.split('=')[1];
if (recheckHost && !/^[a-z0-9.-]+$/.test(recheckHost)) throw new Error('Invalid recheck host');
const output = recheckHost
  ? new URL(`file:///tmp/webmcp-native-recheck-${recheckHost}.json`)
  : new URL('../src/data/native-audit.json', import.meta.url);
const cfg = { respectRobots: true, userAgent: 'WebMCPHU-Bot/0.2 (+https://webmcp.hu/meres)', robotsTimeoutMs: 10000 };
const flags = ['--enable-features=WebMCP'];
const now = () => new Date().toISOString();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const report = { version: 1, mode: 'native-cdp', browser: '', flags, controlPassed: false, startedAt: now(), finishedAt: null, results: [], observation: 'DOMContentLoaded plus 8000ms; 90000ms navigation timeout; no tool execution, no shims, no authentication; only main-frame final registry; robots checked before each allowed main-document URL; unapproved redirects blocked before request.' };
let writes = Promise.resolve();
function persist() { const text = JSON.stringify(report, null, 2) + '\n'; writes = writes.then(async () => { const temp = new URL(output.href + '.tmp'); await writeFile(temp, text); await rename(temp, output); }); return writes; }
function registry(cdp) {
  const tools = new Map(); const events = [];
  cdp.on('WebMCP.toolsAdded', event => {
    if (events.length < 100) events.push({ type: 'added', ...event });
    for (const tool of event.tools ?? []) tools.set(`${tool.frameId ?? event.frameId}:${tool.name}`, { ...tool, frameId: tool.frameId ?? event.frameId });
  });
  cdp.on('WebMCP.toolsRemoved', event => {
    if (events.length < 100) events.push({ type: 'removed', ...event });
    for (const tool of event.tools ?? []) tools.delete(`${tool.frameId ?? event.frameId}:${tool.name ?? tool}`);
    for (const name of event.toolNames ?? []) tools.delete(`${event.frameId}:${name}`);
  });
  return { tools, events, replay: async frameId => { await cdp.send('WebMCP.disable'); tools.clear(); await cdp.send('WebMCP.enable'); await cdp.send('Runtime.evaluate', { expression: '0' }); return [...tools.values()].filter(t => t.frameId === frameId); } };
}
const proxy = await startBrowserProxy();
let browser;
try {
  browser = await chromium.launch({ headless: true, chromiumSandbox: true, proxy: { server: proxy.server }, args: [...flags, ...BROWSER_NETWORK_ARGS] });
  report.browser = `Chromium ${browser.version()}`;
  const context = await browser.newContext(); const page = await context.newPage();
  const ua = await page.evaluate(() => navigator.userAgent);
  await context.route('https://native-control.invalid/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Native control</title><p>No page scripts</p>' }));
  const cdp = await context.newCDPSession(page); const reg = registry(cdp);
  await cdp.send('WebMCP.enable'); await page.goto('https://native-control.invalid/', { waitUntil: 'domcontentloaded' });
  const frameId = (await cdp.send('Page.getFrameTree')).frameTree.frame.id;
  const negative = await reg.replay(frameId);
  await page.evaluate(() => document.modelContext.registerTool({ name: 'native_audit_control', description: 'Read-only synthetic audit control; never invoked.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true }, execute: () => ({ content: [{ type: 'text', text: 'never invoked' }] }) }));
  const observed = [...reg.tools.values()]; const replay = await reg.replay(frameId);
  report.controls = { negativeCount: negative.length, observed, replay, events: reg.events };
  report.controlPassed = negative.length === 0 && observed.some(t => t.name === 'native_audit_control') && replay.length === 1 && replay[0].name === 'native_audit_control';
  await context.close();
  if (!report.controlPassed) throw new Error('Native controls failed');
  await persist();
  const catalog = JSON.parse(await readFile(new URL('src/data/catalog.json', new URL('../', import.meta.url)), 'utf8'));
  // Every catalog entry is attempted, including editorially rejected and never-audited entries.
  // A single-host second pass writes to a separate temporary report, never to publication data.
  const entries = recheckHost ? catalog.entries.filter(e => e.host === recheckHost) : catalog.entries;
  if (recheckHost && entries.length !== 1) throw new Error(`Unknown recheck host: ${recheckHost}`);
  report.publishedCount = entries.length; // version-1 validator field: exact attempted count, not publications
  report.attemptedCount = entries.length;
  async function audit(entry) {
    const result = { host: entry.host, status: 'inconclusive', checkedAt: now(), startedAt: now(), finishedAt: null, url: '', tools: [], reason: '', errors: [], robots: [], nativeSurface: null, httpStatus: null, waitAfterDOMContentLoadedMs: 8000 };
    let context, policyFailure = null;
    try {
      let snapshot;
      try { snapshot = JSON.parse(await readFile(new URL(`snapshot/sites/${entry.host}.json`, root), 'utf8')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      result.measuredUrl = snapshot?.url ?? null;
      const allowedHosts = [entry.host, ...(entry.aliases ?? [])];
      const selectedUrl = pickInitialUrl(entry, snapshot?.url);
      result.url = selectedUrl.url;
      result.urlSource = selectedUrl.urlSource;
      const initial = await checkRobots(result.url, cfg); result.robots.push({ url: result.url, ...initial });
      if (!initial.allowed) throw new Error(initial.reason);
      await sleep(initial.crawlDelayMs);
      context = await browser.newContext({ userAgent: `${ua} ${cfg.userAgent}`, locale: 'hu-HU' }); // mint a prober: a magyar változat
      const page = await context.newPage(); const cdp = await context.newCDPSession(page); const reg = registry(cdp);
      let mainFrameId = (await cdp.send('Page.getFrameTree')).frameTree.frame.id;
      let approvedUrl = new URL(result.url).href;
      page.on('pageerror', error => { if (result.errors.length < 20) result.errors.push(String(error).slice(0, 1500)); });
      cdp.on('Fetch.requestPaused', async event => {
        try {
          if (event.frameId === mainFrameId && event.request.url !== approvedUrl) {
            if (!isApprovedUrl(entry, event.request.url)) {
              policyFailure = 'redirect-host-not-canonical-or-explicit-alias';
              await cdp.send('Fetch.failRequest', { requestId: event.requestId, errorReason: 'BlockedByClient' });
              return;
            }
            const decision = await checkRobots(event.request.url, cfg);
            result.robots.push({ url: event.request.url, ...decision });
            if (!decision.allowed) { policyFailure = decision.reason; await cdp.send('Fetch.failRequest', { requestId: event.requestId, errorReason: 'BlockedByClient' }); return; }
            await sleep(decision.crawlDelayMs); approvedUrl = event.request.url;
          }
          await cdp.send('Fetch.continueRequest', { requestId: event.requestId });
        } catch (error) { policyFailure = String(error); await cdp.send('Fetch.failRequest', { requestId: event.requestId, errorReason: 'BlockedByClient' }).catch(() => {}); }
      });
      await cdp.send('Fetch.enable', { patterns: [{ resourceType: 'Document', requestStage: 'Request' }] });
      await cdp.send('WebMCP.enable');
      // A homelabon (2 mag, 3 párhuzamos oldal) egy Shopify-bolt DCL-je 20-30 mp; 30 mp-nél jó oldalak estek ki.
      const response = await page.goto(result.url, { waitUntil: 'domcontentloaded', timeout: 90000 });
      result.domContentLoadedAt = now();
      await page.waitForTimeout(8000); result.observationEndedAt = now();
      result.url = page.url();
      // A later main-document navigation must also have a successful HTTP response.
      result.httpStatus = response?.status() ?? null;
      result.responseUrl = response?.url() ?? null;
      const tree = (await cdp.send('Page.getFrameTree')).frameTree.frame;
      mainFrameId = tree.id; result.mainFrameId = mainFrameId;
      result.nativeSurface = await page.evaluate(() => ({ documentModelContext: !!document.modelContext, navigatorModelContext: !!navigator.modelContext, registerToolType: typeof document.modelContext?.registerTool, registerToolSource: document.modelContext?.registerTool ? Function.prototype.toString.call(document.modelContext.registerTool) : null }));
      const finalTools = await reg.replay(mainFrameId);
      result.tools = finalTools.map(tool => { const copy = { ...tool }; if (typeof copy.inputSchema === 'string') { try { copy.inputSchema = JSON.parse(copy.inputSchema); } catch {} } if (copy.stackTrace?.callFrames) copy.stackTrace = { ...copy.stackTrace, callFrames: copy.stackTrace.callFrames.slice(0, 30), parent: undefined }; return copy; });
      result.registrationEvents = reg.events.slice(0, 40);
      const text = await page.locator('body').innerText({ timeout: 3000 }).catch(() => '');
      const title = await page.title(); result.title = title;
      const challenge = /just a moment|checking your browser|verify (you are|that you are) human|access denied|attention required|captcha|ellenőrizze, hogy.*ember/i.test(title + '\n' + text.slice(0, 10000));
      const origin = new URL(result.url); result.finalOrigin = origin.origin;
      if (policyFailure) throw new Error(`redirect-robots: ${policyFailure}`);
      if (result.httpStatus < 200 || result.httpStatus >= 300 || !result.httpStatus) throw new Error(`http-not-2xx:${result.httpStatus}`);
      if (result.url !== response?.url()) throw new Error('main-document-changed-after-initial-response');
      if (!allowedHosts.includes(origin.hostname)) throw new Error('final-origin-not-canonical-or-explicit-alias');
      if (challenge) throw new Error('possible-error-or-bot-challenge');
      // Unrelated analytics/theme errors do not invalidate a native registry entry.
      // Preserve them as diagnostics; native availability and registry are checked below.
      result.warnings = result.errors.length ? ['Page script errors observed; tool execution was not tested.'] : [];
      if (!result.nativeSurface.registerToolSource?.includes('[native code]')) throw new Error('native-registerTool-not-available-or-replaced');
      if (!result.tools.length) { result.status = 'no-native-tools'; result.reason = 'No final main-frame native CDP tools observed in the bounded window; not a universal unsupported verdict.'; }
      else if (result.tools.every(t => typeof t.name === 'string' && t.name.trim() && typeof t.description === 'string' && t.description.trim() && (t.inputSchema === undefined || (t.inputSchema && typeof t.inputSchema === 'object' && !Array.isArray(t.inputSchema))))) { result.status = 'confirmed'; result.reason = 'Nonempty final native CDP main-frame registry with valid metadata on an allowed host.'; }
      else throw new Error('invalid-tool-metadata');
    } catch (error) { result.status = 'inconclusive'; result.reason = (policyFailure ?? String(error).split('\n')[0]).slice(0, 2000); }
    finally { await context?.close(); result.finishedAt = now(); report.results.push(result); await persist(); console.log(`${report.results.length}/${entries.length} ${entry.host}: ${result.status} (${result.tools.length}) ${result.reason}`); }
  }
  let cursor = 0;
  await Promise.all(Array.from({ length: recheckHost ? 1 : 3 }, async () => { while (cursor < entries.length) await audit(entries[cursor++]); }));
  if (!recheckHost) for (const entry of retryEntries(entries, report.results)) {
    report.results = report.results.filter(r => r.host !== entry.host);
    await audit(entry);
  }
} catch (error) { report.error = String(error); console.error(error); process.exitCode = 1; }
finally { await browser?.close(); await proxy.close(); report.finishedAt = now(); await persist(); console.log(JSON.stringify({ total: report.results.length, confirmed: report.results.filter(r => r.status === 'confirmed').length, noNativeTools: report.results.filter(r => r.status === 'no-native-tools').length, inconclusive: report.results.filter(r => r.status === 'inconclusive').length, controlPassed: report.controlPassed })); }
