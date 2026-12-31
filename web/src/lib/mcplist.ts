// Kereszthivatkozás az mcplist.hu adatlapjára. A testvéroldal publikált tételeinek helyi másolatából
// dolgozik (scripts/refresh-mcplist.mjs). A másolat hiányozhat: akkor nincs link.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const FILE = process.env.MCPLIST_CATALOG_FILE ?? join(process.cwd(), 'src', 'data', 'mcplist.json');

const published: Set<string> = new Set(existsSync(FILE)
  ? JSON.parse(readFileSync(FILE, 'utf8')).entries.filter((e: { state: string }) => e.state === 'published').map((e: { host: string }) => e.host)
  : []);
/** Az mcplist.hu címe; üres, ha a testvéroldalon nincs publikált tétel, így nem lesz hibás link. */
export const mcplistBase: string = published.size ? 'https://mcplist.hu' : '';

export function mcplistUrl(hosts: string[]): string | null {
  const host = hosts.find((h) => published.has(h));
  return host ? `${mcplistBase}/info/${host}/` : null;
}
