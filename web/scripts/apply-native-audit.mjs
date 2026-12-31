#!/usr/bin/env node
// Run from web/: node scripts/apply-native-audit.mjs [--previous <előző native-audit.json>]
// Only a completed, exactly full-coverage report may change publication state.
// Az előző riporttal egy publikált oldal csak a carryOrHide szabálya szerint kerül le;
// enélkül az első sikertelen mérés is leveszi. A változásokat Markdown-listaként írja ki.
import { readFileSync, writeFileSync } from 'node:fs';
import { readNativeAudit, verificationError } from '../src/lib/native-audit.ts';
import { carryOrHide, editoriallyEligible, requireFullCoverage } from './native-audit-policy.mjs';

const auditPath = 'src/data/native-audit.json';
const report = readNativeAudit(auditPath);
const prevPath = process.argv[process.argv.indexOf('--previous') + 1];
const previous = process.argv.includes('--previous') ? readNativeAudit(prevPath) : null;
const path = 'src/data/catalog.json';
const catalog = JSON.parse(readFileSync(path, 'utf8'));
requireFullCoverage(catalog, report);
const results = new Map(report.results.map(r => [r.host, r]));
const prevResults = new Map((previous?.results ?? []).map(r => [r.host, r]));
let confirmed = 0, review = 0, editorial = 0;
const changes = [];
for (const entry of catalog.entries) {
  if (!editoriallyEligible(entry)) { editorial++; continue; }
  let result = results.get(entry.host);
  if (entry.state === 'published' && previous) {
    const decision = carryOrHide(prevResults.get(entry.host), result);
    if (decision.result !== result) {
      changes.push(`- ${entry.host}: most ${result.status}, fent marad (az utolsó megerősítés: ${decision.result.checkedAt}, kihagyás: ${decision.result.misses})`);
      report.results[report.results.indexOf(result)] = result = decision.result;
    }
  }
  const problem = verificationError(result, [entry.host, ...(entry.aliases ?? [])]);
  if (!problem) {
    if (entry.state !== 'published') changes.push(`- ${entry.host}: **újra publikált** (natív eszközök megerősítve)`);
    entry.state = 'published'; entry.stateNote = null; confirmed++;
  } else {
    if (entry.state === 'published') changes.push(`- ${entry.host}: **lekerül a listáról** — ${result.status}: ${result.reason || problem}`);
    entry.state = 'review';
    entry.stateNote = `Natív WebMCP ellenőrzés (${result.checkedAt}): ${result.status === 'no-native-tools' ? 'a megfigyelési időablak végén nem találtunk natív eszközregisztrációt' : 'a támogatás nem igazolható'}. ${result.reason || problem}. A korábbi shim találat önmagában nem elegendő.`;
    review++;
  }
}
writeFileSync(path, JSON.stringify(catalog, null, 2) + '\n');
if (previous) writeFileSync(auditPath, JSON.stringify(report, null, 2) + '\n');
console.log(`Natív audit alkalmazva: ${confirmed} publikált, ${review} natív okból felülvizsgálandó, ${editorial} szerkesztői elutasítás megtartva (${results.size} ellenőrzött host).`);
if (changes.length) console.log(changes.join('\n'));
