-- 0002_platform_scans visszagörgetése (kézi, lásd 0001_down.sql).
DROP INDEX IF EXISTS idx_pscan_host;
DROP INDEX IF EXISTS idx_pscan_platform;
DROP INDEX IF EXISTS idx_pscan_run;
DROP TABLE IF EXISTS platform_scans;
