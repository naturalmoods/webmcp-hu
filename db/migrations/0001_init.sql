-- webmcp.hu — 0001_init
-- Cél: EGY séma, amit a lokális gyűjtő (node:sqlite) és a Cloudflare D1 is futtat.
-- D1 forward-only migrációkat használ (nincs `down`); a visszagörgetés kézi SQL,
-- lásd db/rollback/0001_down.sql. Ez a fájl idempotens (IF NOT EXISTS mindenhol),
-- így üres és már migrált adatbázison is lefut.

-- Egy mérési futás. A prober generálja a run_id-t, és MINDEN batch ezt küldi,
-- így az /ingest tudja, mely hostokra vonatkozik a diff (részleges batch nem
-- jelölhet eltűntnek olyan toolt, ami csak egy másik batchben van benne).
CREATE TABLE IF NOT EXISTS probe_runs (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id              TEXT NOT NULL UNIQUE,       -- pl. '2026-09-07T21:00:00Z/tierA'
  tier                TEXT NOT NULL,              -- 'A' | 'B' | 'F0' | 'funnelB' | 'submit'
  status              TEXT NOT NULL,              -- 'running' | 'done' | 'aborted'
  started_at          TEXT NOT NULL,
  finished_at         TEXT,
  domains_seeded      INTEGER NOT NULL DEFAULT 0, -- a seed listában ennyi volt
  domains_prefiltered INTEGER NOT NULL DEFAULT 0, -- statikus előszűrőn átment (Tier B)
  domains_probed      INTEGER NOT NULL DEFAULT 0, -- böngészővel megnyitva
  hits                INTEGER NOT NULL DEFAULT 0,
  errors              INTEGER NOT NULL DEFAULT 0,
  robots_blocked      INTEGER NOT NULL DEFAULT 0,
  notes               TEXT
);

-- Batch-idempotencia: újrapróbált POST /ingest ne duplázza a számlálókat.
CREATE TABLE IF NOT EXISTS ingest_batches (
  run_id       TEXT NOT NULL,
  batch_seq    INTEGER NOT NULL,
  received_at  TEXT NOT NULL,
  domains      INTEGER NOT NULL,
  PRIMARY KEY (run_id, batch_seq)
);

-- Egy megmért oldal. Minden megnézett domain bekerül, akkor is, ha nincs toolja:
-- ez a lefedettség bizonyítéka ("hetente N domaint mérünk"), és ebből számolható
-- a hibaarány. A publikus regiszter csak a status IN ('live','gone','submitted')
-- sorokat mutatja.
CREATE TABLE IF NOT EXISTS sites (
  host            TEXT PRIMARY KEY,
  url             TEXT NOT NULL,
  title           TEXT,
  description     TEXT,
  category        TEXT,
  status          TEXT NOT NULL,      -- 'live' | 'gone' | 'clean' | 'error' | 'blocked' | 'submitted'
  surface         TEXT,               -- 'document.modelContext' | 'navigator.modelContext' | 'navigator.modelContextTesting'
  api             TEXT,               -- 'registerTool' | 'provideContext'
  tool_count      INTEGER NOT NULL DEFAULT 0,
  -- Domain-életút: mikor került be a listánkba, mikor mértük utoljára.
  first_seen_at   TEXT NOT NULL,      -- a sor létrejötte (első mérés)
  last_probe_at   TEXT NOT NULL,
  -- Tool-életút: a publikus regiszter "először láttuk" adata EZ, nem a fenti.
  -- NULL = megmértük, de toolt még sosem találtunk rajta.
  first_hit_at    TEXT,
  last_hit_at     TEXT,
  last_run_id     TEXT,
  tier            TEXT,               -- melyik funnelből jött
  source          TEXT NOT NULL,      -- 'crawl' | 'submit' | 'webmcp.com' | 'github'
  -- Egymást követő futások toolok nélkül. Diagnosztika: a status váltása
  -- bizonyíték-alapú (lásd src/ingest-core.js), nem ezen a számlálón lóg.
  miss_streak     INTEGER NOT NULL DEFAULT 0,
  http_status     INTEGER,
  last_error      TEXT
);

-- Toolokat SOSEM törlünk, csak removed_at-ot állítunk (4.3 tervezési döntés):
-- az időbeli változás értékesebb adat, mint a pillanatkép.
CREATE TABLE IF NOT EXISTS tools (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  host            TEXT NOT NULL REFERENCES sites(host) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  title           TEXT,
  description     TEXT,
  input_schema    TEXT,               -- JSON string
  annotations     TEXT,               -- JSON string: readOnlyHint stb.
  page_path       TEXT NOT NULL DEFAULT '/',
  surface         TEXT,
  api             TEXT,
  first_seen_at   TEXT NOT NULL,
  last_seen_at    TEXT NOT NULL,
  removed_at      TEXT,               -- NULL = él
  UNIQUE (host, name, page_path)
);

CREATE INDEX IF NOT EXISTS idx_tools_host        ON tools(host);
CREATE INDEX IF NOT EXISTS idx_tools_live        ON tools(host, removed_at);
CREATE INDEX IF NOT EXISTS idx_sites_status      ON sites(status, last_hit_at);
CREATE INDEX IF NOT EXISTS idx_sites_last_probe  ON sites(last_probe_at);
CREATE INDEX IF NOT EXISTS idx_sites_run         ON sites(last_run_id);
