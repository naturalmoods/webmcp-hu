// Nyers kimenet: egy JSON objektum soronként. Diagnosztikára és a D1-be történő
// későbbi visszajátszásra. A prober állapotmentes marad (4.2) — ez csak napló.
'use strict';
const fs = require('fs');
const path = require('path');

class JsonlSink {
  // Szinkron append batch-enként, NEM write-stream: a stream bufferelt sorai
  // elveszik, ha a folyamat process.exit()-tel áll le (ezt élesben találtuk el,
  // futásonként csak az első eredmény íródott ki).
  constructor(filePath) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.filePath = filePath;
    this.counters = { domains: 0, hits: 0, errors: 0, blocked: 0 };
  }
  startRun() {}
  finishRun() {}
  write({ runId, tier, batchSeq, results }) {
    let chunk = '';
    for (const r of results) {
      chunk += JSON.stringify({ run_id: runId, tier, batch_seq: batchSeq, ...r }) + '\n';
      this.counters.domains++;
      if (r.status === 'live') this.counters.hits++;
      else if (r.status === 'blocked') this.counters.blocked++;
      else if (r.status === 'error') this.counters.errors++;
    }
    fs.appendFileSync(this.filePath, chunk);
    return { skipped: false, counters: { ...this.counters } };
  }
  runSummary() { return this.counters; }
  close() {}
}
module.exports = { JsonlSink };
