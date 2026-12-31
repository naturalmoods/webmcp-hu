#!/usr/bin/env node
// A testvéroldal publikált tételeinek helyi másolata a kereszthivatkozásokhoz (src/data/mcplist.json).
// A heti mérés futtatja. Hibánál nem ír semmit, a régi másolat marad.
import { writeFileSync } from 'node:fs';

const res = await fetch('https://mcplist.hu/katalogus.json', { signal: AbortSignal.timeout(20_000) });
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const { sites } = await res.json();
if (!Array.isArray(sites) || !sites.length || sites.some((s) => typeof s.host !== 'string')) throw new Error('ismeretlen vagy üres katalógus');
const entries = sites.map(({ host }) => ({ host, state: 'published' }));
writeFileSync(new URL('../src/data/mcplist.json', import.meta.url), `${JSON.stringify({ version: 1, entries }, null, 1)}\n`);
console.log(`mcplist.hu: ${entries.length} publikált tétel`);
