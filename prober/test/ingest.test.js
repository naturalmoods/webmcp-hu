// Az /ingest diff-logika tesztjei. Ugyanez a modul fut majd a Workerben, tehát
// ezek a tesztek a Worker /ingest tesztjei is (P6 kapu, előrehozva).
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { SqliteSink } = require('../src/sinks/sqlite');

let n = 0;
function freshSink() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webmcphu-test-'));
  const sink = new SqliteSink(path.join(dir, `t${n++}.sqlite`));
  sink.startRun({ runId: 'run-1', tier: 'T' });
  return sink;
}
const site = (host, status, tools = []) => ({
  host, url: `https://${host}`, status, tools, title: host, description: null,
  surface: tools.length ? 'document.modelContext' : null, api: tools.length ? 'registerTool' : null,
  httpStatus: status === 'error' ? 500 : 200, error: null,
});
const tool = (name, extra = {}) => ({ name, title: name, description: 'd', inputSchema: { type: 'object' }, api: 'registerTool', surface: 'document.modelContext', ...extra });
const rows = (sink, sql, ...p) => sink.db.prepare(sql).all(...p);
const one = (sink, sql, ...p) => sink.db.prepare(sql).get(...p);

test('új tool → INSERT, a site live lesz', () => {
  const s = freshSink();
  const r = s.write({ runId: 'run-1', tier: 'T', batchSeq: 0, results: [site('a.hu', 'live', [tool('x'), tool('y')])] });
  assert.equal(r.counters.tools_added, 2);
  assert.equal(one(s, 'select status, tool_count, first_hit_at from sites where host=?', 'a.hu').status, 'live');
  assert.equal(one(s, 'select count(*) c from tools where removed_at is null').c, 2);
  assert.equal(JSON.parse(one(s, 'select input_schema from tools where name=?', 'x').input_schema).type, 'object');
});

test('változatlan tool → csak last_seen_at frissül, removed_at marad NULL', () => {
  const s = freshSink();
  s.write({ runId: 'run-1', tier: 'T', batchSeq: 0, results: [site('a.hu', 'live', [tool('x')])] });
  const first = one(s, 'select first_seen_at, last_seen_at from tools where name=?', 'x');
  s.write({ runId: 'run-2', tier: 'T', batchSeq: 0, results: [site('a.hu', 'live', [tool('x')])] });
  const after = one(s, 'select first_seen_at, last_seen_at, removed_at from tools where name=?', 'x');
  assert.equal(after.first_seen_at, first.first_seen_at, 'first_seen_at nem változhat');
  assert.equal(after.removed_at, null);
});

test('eltűnt tool élő oldalon → removed_at, de a sor megmarad', () => {
  const s = freshSink();
  s.write({ runId: 'run-1', tier: 'T', batchSeq: 0, results: [site('a.hu', 'live', [tool('x'), tool('y')])] });
  s.write({ runId: 'run-2', tier: 'T', batchSeq: 0, results: [site('a.hu', 'live', [tool('x')])] });
  assert.equal(one(s, 'select count(*) c from tools').c, 2, 'toolt sosem törlünk');
  assert.equal(one(s, 'select removed_at from tools where name=?', 'y').removed_at !== null, true);
  assert.equal(one(s, 'select removed_at from tools where name=?', 'x').removed_at, null);
});

test('visszatérő tool → removed_at NULL, az eredeti first_seen_at megmarad', () => {
  const s = freshSink();
  s.write({ runId: 'r1', tier: 'T', batchSeq: 0, results: [site('a.hu', 'live', [tool('x')])] });
  const orig = one(s, 'select first_seen_at from tools where name=?', 'x').first_seen_at;
  s.write({ runId: 'r2', tier: 'T', batchSeq: 0, results: [site('a.hu', 'live', [])] });
  assert.notEqual(one(s, 'select removed_at from tools where name=?', 'x').removed_at, null);
  s.write({ runId: 'r3', tier: 'T', batchSeq: 0, results: [site('a.hu', 'live', [tool('x')])] });
  const back = one(s, 'select first_seen_at, removed_at from tools where name=?', 'x');
  assert.equal(back.removed_at, null, 'újra él');
  assert.equal(back.first_seen_at, orig, 'a történet nem veszik el');
});

test('sikeres betöltés 0 toollal korábbi találat után → gone + toolok lezárva', () => {
  const s = freshSink();
  s.write({ runId: 'r1', tier: 'T', batchSeq: 0, results: [site('a.hu', 'live', [tool('x')])] });
  s.write({ runId: 'r2', tier: 'T', batchSeq: 0, results: [site('a.hu', 'clean', [])] });
  assert.equal(one(s, 'select status from sites where host=?', 'a.hu').status, 'gone');
  assert.notEqual(one(s, 'select removed_at from tools where name=?', 'x').removed_at, null);
});

test('HIBÁS mérés NEM töröl toolt és nem veszi el a live státuszt', () => {
  const s = freshSink();
  s.write({ runId: 'r1', tier: 'T', batchSeq: 0, results: [site('a.hu', 'live', [tool('x')])] });
  s.write({ runId: 'r2', tier: 'T', batchSeq: 0, results: [{ ...site('a.hu', 'error'), error: 'timeout' }] });
  assert.equal(one(s, 'select status from sites where host=?', 'a.hu').status, 'live', 'egy timeout nem tünteti el az oldalt');
  assert.equal(one(s, 'select removed_at from tools where name=?', 'x').removed_at, null, 'a bizonyíték hiánya nem a hiány bizonyítéka');
});

test('robots-tiltás NEM töröl toolt', () => {
  const s = freshSink();
  s.write({ runId: 'r1', tier: 'T', batchSeq: 0, results: [site('a.hu', 'live', [tool('x')])] });
  s.write({ runId: 'r2', tier: 'T', batchSeq: 0, results: [{ ...site('a.hu', 'blocked'), error: 'robots-disallow:*' }] });
  assert.equal(one(s, 'select removed_at from tools where name=?', 'x').removed_at, null);
  assert.equal(one(s, 'select status from sites where host=?', 'a.hu').status, 'live');
});

test('3 egymást követő sikertelen mérés → gone, toolok lezárva', () => {
  const s = freshSink();
  s.write({ runId: 'r1', tier: 'T', batchSeq: 0, results: [site('a.hu', 'live', [tool('x')])] });
  for (const r of ['r2', 'r3', 'r4']) {
    s.write({ runId: r, tier: 'T', batchSeq: 0, results: [{ ...site('a.hu', 'error'), error: 'http-404' }] });
  }
  const row = one(s, 'select status, miss_streak from sites where host=?', 'a.hu');
  assert.equal(row.status, 'gone');
  assert.equal(row.miss_streak, 3);
  assert.notEqual(one(s, 'select removed_at from tools where name=?', 'x').removed_at, null);
});

test('RÉSZLEGES BATCH: az A hostot tartalmazó batch nem nyúl a B host tooljaihoz', () => {
  const s = freshSink();
  s.write({ runId: 'r1', tier: 'T', batchSeq: 0, results: [site('a.hu', 'live', [tool('x')]), site('b.hu', 'live', [tool('z')])] });
  // r2 csak a.hu-t tartalmazza — b.hu toolja ettől NEM tűnhet el
  s.write({ runId: 'r2', tier: 'T', batchSeq: 0, results: [site('a.hu', 'live', [tool('x')])] });
  assert.equal(one(s, 'select removed_at from tools where name=?', 'z').removed_at, null, 'a diff hatóköre a batch');
  assert.equal(one(s, 'select status from sites where host=?', 'b.hu').status, 'live');
});

test('IDEMPOTENCIA: ugyanaz a (run_id, batch_seq) másodszor nem ír és nem duplán számol', () => {
  const s = freshSink();
  const results = [site('a.hu', 'live', [tool('x')])];
  const a = s.write({ runId: 'run-1', tier: 'T', batchSeq: 7, results });
  const b = s.write({ runId: 'run-1', tier: 'T', batchSeq: 7, results });
  assert.equal(a.skipped, false);
  assert.equal(b.skipped, true, 'a második alkalmazás kimarad');
  assert.equal(one(s, 'select hits from probe_runs where run_id=?', 'run-1').hits, 1, 'a számláló nem duplázódik');
  assert.equal(rows(s, 'select * from ingest_batches').length, 1);
});

test('a lefedettség bizonyítéka: a toolt nem tartalmazó domain is bekerül', () => {
  const s = freshSink();
  s.write({ runId: 'r1', tier: 'T', batchSeq: 0, results: [site('c.hu', 'clean', [])] });
  const row = one(s, 'select status, first_hit_at, last_probe_at from sites where host=?', 'c.hu');
  assert.equal(row.status, 'clean');
  assert.equal(row.first_hit_at, null, 'sosem volt találat');
  assert.ok(row.last_probe_at, 'de megmértük');
});
