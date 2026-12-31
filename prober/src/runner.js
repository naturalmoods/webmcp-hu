// Futás-vezénylés: sor, párhuzamosság, udvariassági padló, batchelés.
'use strict';

const { chromium } = require('playwright');
const { probeOne } = require('./probe');
const { startBrowserProxy, BROWSER_NETWORK_ARGS } = require('./browser-proxy');

const nowIso = () => new Date().toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeRunId(tier) {
  return `${nowIso().replace(/\.\d+Z$/, 'Z')}/tier${tier}`;
}

async function runProbe({ targets, cfg, sink, onResult, source = 'crawl' }) {
  const runId = cfg.runId || makeRunId(cfg.tier);
  const queue = [...targets];
  const total = queue.length;
  let done = 0;
  let batchSeq = 0;
  let pending = [];
  const all = [];
  let aborted = false;

  await sink.startRun({ runId, tier: cfg.tier, seeded: total });

  const flush = async (force = false) => {
    if (!pending.length) return;
    if (!force && pending.length < cfg.batchSize) return;
    const batch = pending;
    pending = [];
    const seq = batchSeq++;
    const res = await sink.write({ runId, tier: cfg.tier, source, batchSeq: seq, results: batch });
    console.log(
      `  [batch ${seq}] ${batch.length} domain → ${res.skipped ? 'SKIP (már látott)' : JSON.stringify(res.counters)}`
    );
  };

  const onSignal = () => { aborted = true; console.log('\n! megszakítás, batch kiürítése...'); };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  let browser, proxy;
  try {
    proxy = await startBrowserProxy(cfg.lookup);
    browser = await chromium.launch({
      chromiumSandbox: true,
      proxy: { server: proxy.server },
      args: [...BROWSER_NETWORK_ARGS, '--disable-dev-shm-usage'],
    });
    const workers = Array.from({ length: Math.max(1, cfg.concurrency) }, async () => {
      while (queue.length && !aborted) {
        const target = queue.shift();
        const t0 = Date.now();
        const r = await probeOne(browser, target, cfg);
        all.push(r);
        pending.push(r);
        done++;
        if (onResult) onResult(r, { done, total });
        await flush(false);
        // Udvariassági padló (per worker).
        const spent = Date.now() - t0;
        if (spent < cfg.perHostDelayMs) await sleep(cfg.perHostDelayMs - spent);
      }
    });
    await Promise.all(workers);
  } catch (err) {
    aborted = true;
    throw err;
  } finally {
    await browser?.close().catch(() => {});
    await proxy?.close();
    await flush(true);
    await sink.finishRun({ runId, status: aborted ? 'aborted' : 'done' });
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }

  return { runId, results: all, aborted, summary: sink.runSummary(runId) };
}

module.exports = { runProbe, makeRunId };
