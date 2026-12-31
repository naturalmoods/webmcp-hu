-- webmcp.hu — 0002_platform_scans
--
-- A platform-passz (Funnel C) megfigyelései. SZÁNDÉKOSAN külön táblában, nem a
-- `sites`-ban, és ez nem kozmetikai döntés:
--
-- A platform-passz csak a HTML-t olvassa (1 kérés, 400 KB plafon). A "nincs
-- WebMCP-jel" megállapítása tehát NEM bizonyíték a toolok hiányára — az
-- implementáció lehet JS bundle-ben, amit ez a pass nem tölt le. Ha ezek az
-- eredmények a `sites.status`-ba folynának `clean`-ként, akkor az ingest-core
-- szemantikája szerint (4.3, 2. pont) egy korábbi találat `gone`-ra fordulna egy
-- olyan megfigyelés miatt, ami semmit nem bizonyít. Az adatromlás pontosan az a
-- fajta lenne, amit a 4.2.1-es csapdalista gyűjt.
--
-- Amit viszont ez a tábla ad: a lefedettség bizonyítéka (hány magyar domaint
-- mértünk meg egyáltalán), és a platform × WebMCP-jel kereszttábla — vagyis a
-- projekt legfontosabb stratégiai száma (ShopRenter 198 → 0, UNAS 338 → 0).

CREATE TABLE IF NOT EXISTS platform_scans (
  host            TEXT NOT NULL,
  run_id          TEXT NOT NULL,
  scanned_at      TEXT NOT NULL,
  status          TEXT NOT NULL,      -- 'signal' | 'mention' | 'clean' | 'error' | 'blocked' | 'dead' | 'dns-halott'
  platforms       TEXT,               -- vesszős lista: 'shopify', 'wordpress+woocommerce', …
  signals         TEXT,               -- vesszős lista: 'shopify-adapter,modelcontext', …
  strength        TEXT,               -- 'strong' | 'weak' | NULL
  lang            TEXT,
  title           TEXT,
  http_status     INTEGER,
  bytes           INTEGER,            -- a hálózaton mért (tömörített)
  truncated       INTEGER NOT NULL DEFAULT 0,  -- a 400 KB plafon elérve → BIZONYTALAN, nem tiszta
  error           TEXT,
  PRIMARY KEY (host, run_id)
);

CREATE INDEX IF NOT EXISTS idx_pscan_run       ON platform_scans(run_id, status);
CREATE INDEX IF NOT EXISTS idx_pscan_platform  ON platform_scans(platforms, strength);
CREATE INDEX IF NOT EXISTS idx_pscan_host      ON platform_scans(host, scanned_at);
