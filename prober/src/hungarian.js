// Magyar-e ez az oldal? A scope (1. szakasz) ".hu és magyar nyelvű/magyar
// üzemeltetésű" oldal, tehát a TLD önmagában nem elég: magyar cégek .com/.eu
// domainen is vannak, és a Funnel B épp őket célozza.
//
// FIGYELEM, mért csapda: az `á é í ó ö ü ú` betűk NEM magyar-specifikusak
// (szlovák, lengyel, cseh, portugál, norvég szövegre is illeszkednek). A
// webmcp.com 540 oldalán egy naiv diakritika-szűrő 10 hamis pozitívat adott:
// `Originálna Drevenica` (sk), `Waísa` (ca), `Co w Górach` (pl), `Karol Elói` (br).
// Egyedül az `ő` és az `ű` (dupla ékezet) gyakorlatilag magyar-specifikus.
'use strict';

const HU_UNIQUE = /[őűŐŰ]/;                       // dupla ékezet: gyakorlatilag csak magyar
const HU_SHARED = /[áéíóöüúÁÉÍÓÖÜÚ]/;            // szükséges, de messze nem elégséges

// Gyakori magyar funkciószavak és webes szövegek. Szóhatárral, hogy az "az"
// ne illeszkedjen az "amazon"-ra.
const HU_WORDS = [
  'és', 'vagy', 'hogy', 'nem', 'igen', 'van', 'lehet', 'kell', 'már', 'még', 'csak', 'ezért',
  'kapcsolat', 'rólunk', 'szolgáltatás', 'szolgáltatásaink', 'árak', 'áraink', 'termékek',
  'bejelentkezés', 'regisztráció', 'kosár', 'kosárba', 'rendelés', 'megrendelés', 'fizetés',
  'kezdőlap', 'főoldal', 'tovább', 'részletek', 'keresés', 'küldés', 'elfogadom',
  'adatkezelési', 'adatvédelmi', 'impresszum', 'tájékoztató', 'süti', 'sütiket', 'sütik',
  'weboldal', 'honlap', 'ügyfél', 'ügyfeleink', 'vállalkozás', 'cégünk', 'magyar',
  'magyarország', 'budapest', 'forint', 'szállítás', 'jelentkezés', 'időpont',
];
const HU_WORD_RE = new RegExp(`(^|[^\\p{L}])(${HU_WORDS.join('|')})([^\\p{L}]|$)`, 'giu');

// Cégformák és magyar telefon/pénz-minták.
const HU_MARKERS = [
  /\b(kft|bt|zrt|nyrt|kkt|e\.?v\.?)\b\.?/i,
  /\+36[\s\-/]?\d{1,2}[\s\-/]?\d{3}/,
  /\b\d[\s.]?\d{3}(?:[\s.]\d{3})*\s?(Ft|HUF)\b/,
  /\b(adószám|cégjegyzékszám|székhely)\b/i,
];

// Pontszám: 3-tól tekintjük magyarnak. A TLD egyedül nem visz át (bár a .hu
// önmagában is a scope-ba tartozik — azt a hívó dönti el), és a shared
// diakritika egyedül sem.
function scoreHungarian(text = '', { host = '', lang = null } = {}) {
  const reasons = [];
  let score = 0;

  if (/\.hu$/i.test(host)) { score += 3; reasons.push('tld:.hu'); }
  if (lang && /^hu\b/i.test(lang)) { score += 3; reasons.push('lang:hu'); }

  const t = String(text || '');
  if (HU_UNIQUE.test(t)) { score += 2; reasons.push('betű:ő/ű'); }

  const words = [...new Set((t.match(HU_WORD_RE) || []).map((m) => m.trim().toLowerCase()))];
  if (words.length) {
    score += Math.min(3, words.length);
    reasons.push(`szó:${words.slice(0, 4).join(',')}${words.length > 4 ? `+${words.length - 4}` : ''}`);
  }
  for (const re of HU_MARKERS) {
    if (re.test(t)) { score += 2; reasons.push('cégjel'); break; }
  }
  // A shared diakritika csak akkor számít, ha már van más jel is.
  if (score > 0 && HU_SHARED.test(t)) { score += 1; reasons.push('ékezet'); }

  return { score, hungarian: score >= 3, reasons };
}

module.exports = { scoreHungarian, HU_UNIQUE, HU_WORDS };
