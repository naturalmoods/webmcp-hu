// Lokális sink: node:sqlite (Node 22+ beépített, nulla dependency), a D1-lel
// AZONOS sémán (db/migrations). Így a gyűjtés Cloudflare nélkül indulhat, és
// amikor a Worker /ingest kész, ez a DB visszajátszható — az ingest valósághű
// teszt-korpusza is egyben.
'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { planWrites } = require('../ingest-core');

const MIGRATIONS_DIR = path.join(__dirname, '..', '..', '..', 'db', 'migrations');

class SqliteSink {
  constructor(dbPath) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA foreign_keys = ON');
    this.migrate();
  }

  migrate() {
    for (const f of fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()) {
      this.db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8'));
    }
  }

  startRun({ runId, tier, seeded = 0, notes = null }) {
    this.db
      .prepare(
        `INSERT INTO probe_runs (run_id, tier, status, started_at, domains_seeded, notes)
         VALUES (?,?,'running',?,?,?)
         ON CONFLICT(run_id) DO UPDATE SET status='running'`
      )
      .run(runId, tier, new Date().toISOString(), seeded, notes);
  }

  finishRun({ runId, status = 'done', notes = null }) {
    this.db
      .prepare(`UPDATE probe_runs SET status=?, finished_at=?, notes=COALESCE(?, notes) WHERE run_id=?`)
      .run(status, new Date().toISOString(), notes, runId);
  }

  readState(hosts) {
    const sites = new Map();
    const tools = new Map();
    for (let i = 0; i < hosts.length; i += 400) {
      const chunk = hosts.slice(i, i + 400);
      const ph = chunk.map(() => '?').join(',');
      for (const row of this.db.prepare(`SELECT * FROM sites WHERE host IN (${ph})`).all(...chunk)) {
        sites.set(row.host, row);
      }
      for (const row of this.db
        .prepare(`SELECT host, name, page_path, removed_at FROM tools WHERE host IN (${ph})`)
        .all(...chunk)) {
        if (!tools.has(row.host)) tools.set(row.host, []);
        tools.get(row.host).push(row);
      }
    }
    return { sites, tools };
  }

  // Egy batch alkalmazása. Idempotens: (run_id, batch_seq) már látott párra nem ír.
  write({ runId, tier, source, batchSeq, results }) {
    const seen = this.db
      .prepare(`SELECT 1 AS x FROM ingest_batches WHERE run_id=? AND batch_seq=?`)
      .get(runId, batchSeq);
    if (seen) return { skipped: true, counters: null };

    const state = this.readState(results.map((r) => r.host));
    const { statements, counters } = planWrites({
      runId, tier, source, batchSeq, now: new Date().toISOString(), results, state,
    });

    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const s of statements) this.db.prepare(s.sql).run(...s.params);
      this.db
        .prepare(
          `UPDATE probe_runs SET
             domains_probed = domains_probed + ?,
             hits           = hits + ?,
             errors         = errors + ?,
             robots_blocked = robots_blocked + ?
           WHERE run_id = ?`
        )
        .run(counters.domains, counters.hits, counters.errors, counters.blocked, runId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return { skipped: false, counters };
  }

  // A platform-passz megfigyelései. NEM az ingest-core-on keresztül: azok a
  // szemantikák (clean = eltűnés bizonyítéka) itt nem érvényesek, mert ez a pass
  // csak a HTML-t látja. Lásd db/migrations/0002.
  writePlatformScans(runId, results) {
    const stmt = this.db.prepare(
      `INSERT INTO platform_scans (
         host, run_id, scanned_at, status, platforms, signals, strength,
         lang, title, http_status, bytes, truncated, error
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(host, run_id) DO UPDATE SET
         status=excluded.status, platforms=excluded.platforms, signals=excluded.signals,
         strength=excluded.strength, lang=excluded.lang, title=excluded.title,
         http_status=excluded.http_status, bytes=excluded.bytes,
         truncated=excluded.truncated, error=excluded.error`
    );
    const now = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const r of results) {
        stmt.run(
          r.host, runId, r.scannedAt || now, r.status,
          (r.platforms || []).join(',') || null,
          (r.webmcp || []).join(',') || null,
          r.strength || null, r.lang || null,
          r.title ? String(r.title).slice(0, 300) : null,
          r.httpStatus ?? null, r.bytes ?? null,
          r.truncated ? 1 : 0, r.error || null
        );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return results.length;
  }

  // --- olvasás az exporthoz ---
  allSites() {
    return this.db.prepare(`SELECT * FROM sites ORDER BY tool_count DESC, host`).all();
  }
  allTools() {
    return this.db.prepare(`SELECT * FROM tools ORDER BY host, name`).all();
  }
  allRuns() {
    // Régebbi adatbázisban az mcplist.hu egykori MCP-futásai is benne lehetnek.
    return this.db.prepare(`SELECT * FROM probe_runs WHERE tier <> 'mcp' ORDER BY started_at`).all();
  }
  latestScans() {
    // A legutóbbi platform-passz minden hostra (egy host több futásban is szerepelhet).
    return this.db.prepare(
      `SELECT s.* FROM platform_scans s
       JOIN (SELECT host, MAX(scanned_at) AS m FROM platform_scans GROUP BY host) l
         ON l.host = s.host AND l.m = s.scanned_at`
    ).all();
  }

  runSummary(runId) {
    return this.db.prepare(`SELECT * FROM probe_runs WHERE run_id=?`).get(runId);
  }

  close() {
    this.db.close();
  }
}

module.exports = { SqliteSink };
