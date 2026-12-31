// Magyar számragozás: a -ból/-ből a szám kiejtett alakjának utolsó tagjához illeszkedik
// (42 = negyvenkettő → 42-ből, 43 = negyvenhárom → 43-ból). Kliensoldalon is fut, ezért nem
// importál adatot.

// Egyesek, tízesek: true, ha mély hangrendű (-ból).
const UNITS_DEEP = [false, false, false, true, false, false, true, false, true, false]; // -, egy, kettő, három, négy, öt, hat, hét, nyolc, kilenc
const TENS_DEEP = [false, false, true, true, false, false, true, false, true, false]; // -, tíz, húsz, harminc, negyven, ötven, hatvan, hetven, nyolcvan, kilencven

function isDeep(n: number): boolean {
  if (n === 0) return true; // nulla
  if (n % 10) return UNITS_DEEP[n % 10]!;
  if (n % 100) return TENS_DEEP[(n % 100) / 10]!;
  if (n % 1000) return true; // száz
  if (n % 1_000_000) return false; // ezer
  return true; // millió
}

/** A szám -ból/-ből ragos alakja, pl. `huFrom(42)` → „42-ből”. */
export const huFrom = (n: number): string => `${n}-${isDeep(n) ? 'ból' : 'ből'}`;
