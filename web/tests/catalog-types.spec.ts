import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { catalogFrom, websiteTypeLabel } from '../src/lib/catalog';

test('hiányzó oldaltípust nem találunk ki; hibás értéket elutasítunk', () => {
  const fixture = join(process.cwd(), 'tests/fixtures');
  const original = catalogFrom(join(fixture, 'catalog-min.json'), join(fixture, 'snapshot-min'));
  expect(websiteTypeLabel(original.publishedSites()[0]!)).toBe('Nincs besorolva');
  const dir = mkdtempSync(join(tmpdir(), 'catalog-types-'));
  try {
    const data = JSON.parse(readFileSync(join(fixture, 'catalog-min.json'), 'utf8'));
    const entry = data.entries.find((e: { state?: string }) => e.state === 'published');
    entry.websiteType = 'Ismeretlen típus';
    const path = join(dir, 'catalog.json');
    writeFileSync(path, JSON.stringify(data));
    expect(catalogFrom(path, join(fixture, 'snapshot-min')).validateCatalog().join('\n')).toContain('érvénytelen oldaltípus');
    entry.websiteType = 'Híroldal';
    writeFileSync(path, JSON.stringify(data));
    const valid = catalogFrom(path, join(fixture, 'snapshot-min'));
    expect(valid.validateCatalog()).toEqual([]);
    expect(websiteTypeLabel(valid.publishedSites().find(s => s.host === entry.host)!)).toBe('Híroldal');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
