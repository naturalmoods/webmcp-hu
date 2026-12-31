// A diffelés EGYETLEN forrása. Tiszta függvény: bemenet az adatbázis jelenlegi
// állapota + a batch eredményei, kimenet parametrizált SQL-utasítások listája.
// Ugyanezt futtatja a lokális node:sqlite sink és később a Worker /ingest — így
// a kettő nem tud elcsúszni egymástól, és a logika unit-tesztelhető DB nélkül.
//
// RÖGZÍTETT SZEMANTIKA (a tervből ez hiányzott, és nélküle hamis adat keletkezik):
//
//  1. HATÓKÖR. A diff CSAK a batchben szereplő hostokra vonatkozik. 200-as
//     batchek mellett különben az első batch az összes többi host tooljait
//     "eltűntnek" jelölné.
//
//  2. BIZONYÍTÉK-ALAPÚ ELTŰNÉS. Toolt csak akkor jelölünk removed_at-tal, ha az
//     oldal SIKERESEN betöltött és nem regisztrált (status 'clean'), vagy betöltött
//     és ez a tool már nincs a listában. Hibára/timeoutra futott mérés SOHA nem
//     töröl: a bizonyíték hiánya nem a hiány bizonyítéka. Ez a legkönnyebben
//     elkövethető adatromlás ebben a rendszerben.
//
//  3. TOOLT SOSEM TÖRLÜNK (4.3). Újra megjelenő tool: removed_at=NULL, az eredeti
//     first_seen_at megmarad — ez adja az időbeli történetet.
//
//  4a. TARTÓS ELÉRHETETLENSÉG. Ha egy oldalnak volt már találata, de 3 egymást
//     követő futásban nem tudtuk megmérni (404, timeout, 5xx), akkor 'gone' —
//     bizonyíték nélkül is, mert a tartós elérhetetlenség maga a bizonyíték.
//     Ilyenkor a toolokat is lezárjuk. 3 futás = 3 hét, nem kapkodunk.
//
//  4. IDEMPOTENCIA. A (run_id, batch_seq) pár az ingest_batches kulcsa; a végrehajtó
//     ezt ellenőrzi, mielőtt bármit alkalmaz, így az újrapróbált batch nem duplázza
//     a számlálókat.
'use strict';

const { validateTools } = require('./tools');
const PAGE_DEFAULT = '/';
const GONE_AFTER_MISSES = 3;

function planWrites({ runId, tier, source = 'crawl', now, results, state, batchSeq = 0 }) {
  const stmts = [];
  const counters = { domains: 0, hits: 0, clean: 0, errors: 0, blocked: 0, tools_added: 0, tools_removed: 0, tools_revived: 0 };

  stmts.push({
    sql: `INSERT INTO ingest_batches (run_id, batch_seq, received_at, domains)
          VALUES (?, ?, ?, ?)`,
    params: [runId, batchSeq, now, results.length],
  });

  for (const result of results) {
    let r = result, tools;
    try { tools = validateTools(r.tools ?? []); }
    catch {
      r = { ...r, status: 'error', tools: [], error: 'invalid-tool-metadata' };
      tools = [];
    }
    counters.domains++;
    const prev = state.sites.get(r.host) || null;
    const everHit = !!(prev && prev.first_hit_at);
    const pagePath = r.pagePath || PAGE_DEFAULT;

    // --- status meghatározása (2. és 4a. pont) ---
    const hadToolsNow = r.status === 'live' && tools.length > 0;
    const missStreak = hadToolsNow ? 0 : (prev ? prev.miss_streak + 1 : 1);
    const streakGone = everHit && !hadToolsNow && missStreak >= GONE_AFTER_MISSES;

    let status;
    if (r.status === 'live') status = 'live';
    else if (r.status === 'clean') status = everHit ? 'gone' : 'clean';
    else if (streakGone) status = 'gone';
    else if (r.status === 'blocked') status = prev && everHit ? prev.status : 'blocked';
    else status = prev && everHit ? prev.status : 'error';

    if (r.status === 'live') counters.hits++;
    else if (r.status === 'clean') counters.clean++;
    else if (r.status === 'blocked') counters.blocked++;
    else counters.errors++;

    // --- sites upsert ---
    stmts.push({
      sql: `INSERT INTO sites (
              host, url, title, description, status, surface, api, tool_count,
              first_seen_at, last_probe_at, first_hit_at, last_hit_at,
              last_run_id, tier, source, miss_streak, http_status, last_error
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(host) DO UPDATE SET
              url          = excluded.url,
              title        = COALESCE(excluded.title, sites.title),
              description  = COALESCE(excluded.description, sites.description),
              status       = excluded.status,
              surface      = COALESCE(excluded.surface, sites.surface),
              api          = COALESCE(excluded.api, sites.api),
              tool_count   = excluded.tool_count,
              last_probe_at= excluded.last_probe_at,
              first_hit_at = COALESCE(sites.first_hit_at, excluded.first_hit_at),
              last_hit_at  = COALESCE(excluded.last_hit_at, sites.last_hit_at),
              last_run_id  = excluded.last_run_id,
              tier         = excluded.tier,
              miss_streak  = excluded.miss_streak,
              http_status  = excluded.http_status,
              last_error   = excluded.last_error`,
      params: [
        r.host, r.url, r.title ?? null, r.description ?? null, status,
        r.surface ?? null, r.api ?? null, hadToolsNow ? tools.length : (prev ? prev.tool_count : 0),
        prev ? prev.first_seen_at : now, now,
        hadToolsNow ? now : null, hadToolsNow ? now : null,
        runId, tier, prev ? prev.source : source, missStreak,
        r.httpStatus ?? null, r.error ?? null,
      ],
    });

    // --- toolok (2., 3. és 4a. pont) ---
    if (r.status === 'error' || r.status === 'blocked') {
      // Nincs bizonyíték — kivéve, ha most fordult tartósan elérhetetlenre.
      if (streakGone) {
        stmts.push({
          sql: `UPDATE tools SET removed_at = ? WHERE host = ? AND removed_at IS NULL`,
          params: [now, r.host],
        });
      }
      continue;
    }

    const known = (state.tools.get(r.host) || []).filter((t) => t.page_path === pagePath);
    const knownLive = new Set(known.filter((t) => !t.removed_at).map((t) => t.name));
    const knownAny = new Map(known.map((t) => [t.name, t]));

    for (const tool of tools) {
      const existing = knownAny.get(tool.name);
      if (!existing) counters.tools_added++;
      else if (existing.removed_at) counters.tools_revived++;

      stmts.push({
        sql: `INSERT INTO tools (
                host, name, title, description, input_schema, annotations,
                page_path, surface, api, first_seen_at, last_seen_at, removed_at
              ) VALUES (?,?,?,?,?,?,?,?,?,?,?,NULL)
              ON CONFLICT(host, name, page_path) DO UPDATE SET
                title        = COALESCE(excluded.title, tools.title),
                description  = COALESCE(excluded.description, tools.description),
                input_schema = COALESCE(excluded.input_schema, tools.input_schema),
                annotations  = COALESCE(excluded.annotations, tools.annotations),
                surface      = excluded.surface,
                api          = excluded.api,
                last_seen_at = excluded.last_seen_at,
                removed_at   = NULL`,
        params: [
          r.host, tool.name, tool.title ?? null, tool.description ?? null,
          tool.inputSchema == null ? null : JSON.stringify(tool.inputSchema),
          tool.annotations == null ? null : JSON.stringify(tool.annotations),
          pagePath, tool.surface ?? r.surface ?? null, tool.api ?? null, now, now,
        ],
      });
    }

    const present = new Set(tools.map((t) => t.name));
    const vanished = [...knownLive].filter((n) => !present.has(n));
    if (vanished.length) {
      counters.tools_removed += vanished.length;
      stmts.push({
        sql: `UPDATE tools SET removed_at = ?
              WHERE host = ? AND page_path = ? AND removed_at IS NULL
                AND name IN (${vanished.map(() => '?').join(',')})`,
        params: [now, r.host, pagePath, ...vanished],
      });
    }
  }

  return { statements: stmts, counters };
}

module.exports = { planWrites, PAGE_DEFAULT };
