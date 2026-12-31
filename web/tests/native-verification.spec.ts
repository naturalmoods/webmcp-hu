import { test, expect } from '@playwright/test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readNativeAudit, verificationError, type NativeResult } from '../src/lib/native-audit';
import { publishedSites, catalogSiteDetail, catalogSites } from '../src/lib/catalog';

const sample: NativeResult = {
  host: 'example.test', status: 'confirmed', checkedAt: '2026-09-08T01:00:00Z',
  url: 'https://example.test/', httpStatus: 200, reason: 'native-registry',
  mainFrameId: 'main', nativeSurface: { registerToolSource: 'function registerTool() { [native code] }' },
  tools: [{ name: 'search', description: 'Search the website', inputSchema: { type: 'object' }, frameId: 'main' }],
};

test('csak sikeres, azonos hoston igazolt natív eszközkészlet fogadható el', () => {
  expect(verificationError(sample, ['example.test'])).toBeNull();
  for (const result of [undefined, { ...sample, status: 'inconclusive' as const },
    { ...sample, tools: [] }, { ...sample, httpStatus: 403 },
    { ...sample, url: 'https://other.test/' }, { ...sample, url: 'http://example.test/' },
    { ...sample, checkedAt: '' }, { ...sample, tools: [...sample.tools, ...sample.tools] },
    { ...sample, tools: [{ name: 'empty', description: '', frameId: 'main' }] },
    { ...sample, nativeSurface: null }, { ...sample, tools: [{ ...sample.tools[0]!, frameId: 'child' }] }]) {
    expect(verificationError(result, ['example.test'])).not.toBeNull();
  }
});

test('befejezetlen audit és sikertelen kontroll nem bizonyíték', () => {
  const dir = mkdtempSync(join(tmpdir(), 'native-gate-'));
  const path = join(dir, 'audit.json');
  const report = { version: 1, mode: 'native-cdp', browser: 'Chromium test', flags: [],
    controlPassed: true, publishedCount: 1, startedAt: sample.checkedAt, finishedAt: sample.checkedAt, results: [sample] };
  try {
    writeFileSync(path, JSON.stringify(report));
    expect(readNativeAudit(path).results).toHaveLength(1);
    for (const bad of [{ ...report, finishedAt: null }, { ...report, controlPassed: false },
      { ...report, mode: 'shim' }, { ...report, results: [sample, sample] },
      { ...report, error: 'interrupted' }, { ...report, results: [] }]) {
      writeFileSync(path, JSON.stringify(bad));
      expect(() => readNativeAudit(path)).toThrow();
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a publikált oldalak és toolok mind natív bizonyítékhoz kötöttek', () => {
  const audit = readNativeAudit(join(process.cwd(), 'src/data/native-audit.json'));
  for (const site of publishedSites()) {
    const result = audit.results.find(r => r.host === site.host);
    expect(verificationError(result, [site.host, ...site.aliases])).toBeNull();
    expect(site.verification).not.toBeNull();
    expect(catalogSiteDetail(site.host).tools.map(t => t.name).sort()).toEqual(result!.tools.map(t => t.name).sort());
    expect(site.measured.toolCount).toBe(result!.tools.length);
  }
  for (const result of audit.results.filter(r => r.status !== 'confirmed')) {
    expect(catalogSites().find(s => s.host === result.host)?.curated.state).toBe('review');
  }
});
