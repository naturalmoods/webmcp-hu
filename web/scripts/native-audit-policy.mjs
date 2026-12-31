// Pure audit decisions: test safe URL selection, exact coverage and editorial vetoes.
export function isApprovedUrl(entry, candidate) {
  try { const url = new URL(candidate); return url.protocol === 'https:' && [entry.host, ...(entry.aliases ?? [])].includes(url.hostname); }
  catch { return false; }
}

export function pickInitialUrl(entry, snapshotUrl) {
  const approved = snapshotUrl && isApprovedUrl(entry, snapshotUrl);
  return {
    url: approved ? snapshotUrl : `https://${entry.host}/`,
    urlSource: approved ? 'snapshot' : snapshotUrl ? 'canonical-fallback-unapproved-snapshot' : 'canonical-fallback-missing-snapshot',
  };
}

export function requireFullCoverage(catalog, report) {
  const expected = new Set(catalog.entries.map(e => e.host));
  const actual = new Set(report.results.map(r => r.host));
  if (expected.size !== catalog.entries.length || actual.size !== report.results.length ||
      expected.size !== actual.size || [...expected].some(host => !actual.has(host)) ||
      report.publishedCount !== expected.size || report.attemptedCount !== expected.size) {
    throw new Error(`Audit coverage mismatch: ${expected.size} catalog hosts, ${actual.size} audited hosts`);
  }
}

// Publikált oldal csak két egymást követő „betöltött, de nincs natív eszköz” mérés után
// kerül le. A nem eldönthető mérés (timeout, robots, HTTP-hiba) nem számít bele, de ha az
// utolsó megerősítés MAX_UNCONFIRMED_DAYS napnál régebbi, az is levesz. Amíg nem kerül le,
// a riportban az utolsó megerősítés marad, `misses` számlálóval és az új kísérlettel.
export const MAX_UNCONFIRMED_DAYS = 21;
export function carryOrHide(prev, next, now = Date.now()) {
  if (next.status === 'confirmed' || prev?.status !== 'confirmed') return { result: next, hide: next.status !== 'confirmed' };
  const misses = (prev.misses ?? 0) + (next.status === 'no-native-tools' ? 1 : 0);
  if (misses >= 2 || now - Date.parse(prev.checkedAt) > MAX_UNCONFIRMED_DAYS * 864e5) return { result: next, hide: true };
  return { result: { ...prev, misses, lastAttempt: { checkedAt: next.checkedAt, status: next.status, reason: next.reason } }, hide: false };
}

// A párhuzamos kör terhelése alatt elbukott, publikált oldalak: ezeket egyenként újramérjük.
export function retryEntries(entries, results) {
  const confirmed = new Set(results.filter(r => r.status === 'confirmed').map(r => r.host));
  return entries.filter(e => e.state === 'published' && !confirmed.has(e.host));
}

export function editoriallyEligible(entry) {
  return entry.state === 'published' ||
    (entry.state === 'review' && entry.stateNote?.startsWith('Natív WebMCP ellenőrzés ('));
}
