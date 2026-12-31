-- 0001_init visszagörgetése. D1-ben nincs automatikus down-migráció:
-- ezt kézzel kell futtatni (wrangler d1 execute --file), és utána a
-- d1_migrations táblából törölni a 0001_init.sql sort.
DROP INDEX IF EXISTS idx_sites_run;
DROP INDEX IF EXISTS idx_sites_last_probe;
DROP INDEX IF EXISTS idx_sites_status;
DROP INDEX IF EXISTS idx_tools_live;
DROP INDEX IF EXISTS idx_tools_host;
DROP TABLE IF EXISTS tools;
DROP TABLE IF EXISTS sites;
DROP TABLE IF EXISTS ingest_batches;
DROP TABLE IF EXISTS probe_runs;
