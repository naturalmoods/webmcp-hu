import type { Capability } from './capabilities.ts';
import { unlabelledTools } from './capabilities.ts';

const LIMIT = 160; // ennyit mutat nagyjából a találati lista

/** Az adatlap meta leírása: a kurált mondat mellett csak mért adat (darabszám, képesség vagy toolnév). */
export function datasheetDescription(o: {
  name: string;
  host: string;
  description: string | null;
  tools: readonly string[];
  capabilities: readonly Capability[];
}): string {
  // A név elöl egyedivé teszi: sok oldal eszközkészlete azonos, a rövid leírások is egyezhetnek.
  const lead = o.description ? `${o.name} – ${o.description.replace(/(?<![.!?])$/, '.')} ` : `${o.name} – `;
  if (o.tools.length === 0) {
    return `${lead}A(z) ${o.host} oldalon a legutóbbi méréskor 0 WebMCP eszközt észleltünk.`;
  }
  // Ha nincs képességcímke, a toolnevek mondják meg, mire valók.
  const uses = o.capabilities.length
    ? o.capabilities.map((c) => c.label.charAt(0).toLocaleLowerCase('hu') + c.label.slice(1))
    : o.tools;
  const partial = o.capabilities.length > 0 && unlabelledTools(o.tools).length > 0;
  const sentence = (n: number) =>
    `${lead}${o.tools.length} WebMCP eszközt észleltünk${partial || n < uses.length ? ', többek között' : ''}: ${uses.slice(0, n).join(', ')}.`;
  let n = uses.length;
  while (n > 1 && sentence(n).length > LIMIT) n--;
  return sentence(n);
}
