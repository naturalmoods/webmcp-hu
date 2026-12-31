import { test, expect } from '@playwright/test';
import { carryOrHide, editoriallyEligible, isApprovedUrl, pickInitialUrl, requireFullCoverage, retryEntries } from '../scripts/native-audit-policy.mjs';

const catalog = { entries: [{ host: 'a.hu' }, { host: 'b.hu' }] };
const report = { publishedCount: 2, attemptedCount: 2, results: [{ host: 'a.hu' }, { host: 'b.hu' }] };

test('csak jóváhagyott HTTPS hoston kezdünk, külső vagy hiányzó snapshotnál saját hostra lépünk', () => {
  const entry = { host: 'a.hu', aliases: ['www.a.hu'] };
  expect(pickInitialUrl(entry, 'https://www.a.hu/termek').url).toBe('https://www.a.hu/termek');
  expect(pickInitialUrl(entry, 'https://other.hu/').url).toBe('https://a.hu/');
  expect(pickInitialUrl(entry, 'http://a.hu/').url).toBe('https://a.hu/');
  expect(pickInitialUrl(entry, undefined).urlSource).toBe('canonical-fallback-missing-snapshot');
  expect(isApprovedUrl(entry, 'https://www.a.hu/termek')).toBe(true);
  expect(isApprovedUrl(entry, 'https://other.hu/')).toBe(false);
  expect(isApprovedUrl(entry, 'http://a.hu/')).toBe(false);
});

test('csak az összes katalógushost teljes, egyedi auditja alkalmazható', () => {
  expect(() => requireFullCoverage(catalog, report)).not.toThrow();
  for (const broken of [
    { ...report, results: [{ host: 'a.hu' }] },
    { ...report, results: [{ host: 'a.hu' }, { host: 'a.hu' }] },
    { ...report, results: [{ host: 'a.hu' }, { host: 'c.hu' }] },
    { ...report, attemptedCount: 1 },
  ]) expect(() => requireFullCoverage(catalog, broken)).toThrow('coverage mismatch');
});

test('csak a meg nem erősített, publikált oldalakat mérjük újra', () => {
  const entries = [{ host: 'jo.hu', state: 'published' }, { host: 'nincs.hu', state: 'published' }, { host: 'timeout.hu', state: 'published' }, { host: 'review.hu', state: 'review' }];
  const results = [{ host: 'jo.hu', status: 'confirmed' }, { host: 'nincs.hu', status: 'no-native-tools' }, { host: 'timeout.hu', status: 'inconclusive' }, { host: 'review.hu', status: 'inconclusive' }];
  expect(retryEntries(entries, results).map((e: { host: string }) => e.host)).toEqual(['nincs.hu', 'timeout.hu']);
});

test('a szerkesztői elutasítást a natív eszköz regisztrációja sem írhatja felül', () => {
  expect(editoriallyEligible({ state: 'published' })).toBe(true);
  expect(editoriallyEligible({ state: 'review', stateNote: 'Natív WebMCP ellenőrzés (2026): átmeneti hiba' })).toBe(true);
  expect(editoriallyEligible({ state: 'review', stateNote: 'Nem publikáljuk: nincs magyar piaci bizonyíték.' })).toBe(false);
});

test('publikált oldal csak két egymás utáni „nincs eszköz” mérés után kerül le; a timeout nem számít bele', () => {
  const now = Date.parse('2026-10-26T00:00:00Z');
  const day = 864e5;
  const ok = { host: 'a.hu', status: 'confirmed', checkedAt: new Date(now - 7 * day).toISOString() };
  const none = { host: 'a.hu', status: 'no-native-tools', checkedAt: new Date(now).toISOString(), reason: 'nincs' };
  const timeout = { ...none, status: 'inconclusive', reason: 'timeout' };

  const first = carryOrHide(ok, none, now);
  expect(first.hide).toBe(false);
  expect(first.result).toMatchObject({ status: 'confirmed', checkedAt: ok.checkedAt, misses: 1, lastAttempt: { status: 'no-native-tools' } });
  expect(carryOrHide(first.result, none, now)).toEqual({ result: none, hide: true });

  expect(carryOrHide(first.result, timeout, now).result.misses).toBe(1);
  expect(carryOrHide(ok, timeout, now).hide).toBe(false);
  expect(carryOrHide({ ...ok, checkedAt: new Date(now - 22 * day).toISOString() }, timeout, now).hide).toBe(true);

  const back = { ...ok, checkedAt: new Date(now).toISOString() };
  expect(carryOrHide(first.result, back, now)).toEqual({ result: back, hide: false });
  expect(carryOrHide(undefined, none, now).hide).toBe(true);
});
