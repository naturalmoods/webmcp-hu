#!/usr/bin/env bash
# Heti mérés: felderítés → újramérés → natív ellenőrzés → kapu → PR a main-re.
# A homelabon a webmcp-heti.timer indítja (lásd ops/README.md).
# Kézzel is futtatható: ops/heti.sh. Nem publikál semmit: minden változás PR-ben jön,
# és csak a merge után kerül ki.
# A node -e blokkokban a ${…} JS-sablonliterál, nem shell-változó.
# shellcheck disable=SC2016
set -euo pipefail
cd "$(dirname "$0")/.."

# Egyszerre csak egy futás dolgozhat a klónon.
# A zár az önújraindításon (exec) át is a miénk marad.
if [ -z "${HETI_FRISS:-}" ]; then
  mkdir -p data
  exec 9>data/heti.lock
  flock -w 3600 9 || { echo "Egy másik heti mérés még fut, nem indulok." >&2; exit 1; }
fi

today=$(date +%F)
branch="auto/heti-$today"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
body="$work/pr.md"
note() { echo "$*" | tee -a "$body"; }

if [ -n "$(git status --porcelain)" ]; then
  # Egy korábbi, félbeszakadt futás maradékát a saját branchen eldobjuk, hogy ne akadjon el örökre.
  case "$(git branch --show-current)" in
    auto/heti-*)
      git reset -q --hard
      git clean -fdq -- snapshot seeds web/src/data
      ;;
    *)
      echo "A munkakönyvtár nem tiszta, nem indulok." >&2
      exit 1
      ;;
  esac
fi
if [ -z "${HETI_FRISS:-}" ]; then
  git fetch -q origin
  git switch -q -C "$branch" origin/main
  # A bash a régi fájlt olvassa tovább (a git új fájlt ír a helyére), ezért a friss main-beli változatot indítjuk.
  HETI_FRISS=1 exec ops/heti.sh "$@"
fi
(cd prober && npm ci --silent)
(cd web && npm ci --silent && npx playwright install chromium >/dev/null)

note "## Felderítés"
(cd prober && node bin/funnel-b.js) || note "- ⚠ A webmcp.com/GitHub-kereső hibával állt le, a régi jelöltlistával megyünk tovább."

# Az űrlapon beküldött oldalak (web/functions/bekuldes.ts): nyitott `bekuldes` issue-k,
# körönként legfeljebb 50, hogy egy spamhullám ne fújja fel a heti (és onnantól állandó) mérést.
gh issue list --label bekuldes --state open --limit 50 --json number,title > "$work/bekuldes-issues.json" \
  || { echo '[]' > "$work/bekuldes-issues.json"; note "- ⚠ A beküldött oldalakat nem sikerült lekérni."; }
# A címet újra ellenőrizzük (ugyanaz a minta, mint a Functionben): az issue címe szerkeszthető.
node -e '
const fs = require("fs");
const HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/;
const issues = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
console.log(JSON.stringify(issues.map((i) => i.title.trim().toLowerCase()).filter((h) => HOST.test(h)).map((host) => ({ host }))));
' "$work/bekuldes-issues.json" > "$work/bekuldes.json"
note "- Beküldött oldal: $(node -p "require('$work/bekuldes.json').length")"

# A havi platformkör ~37 ezer domaint kérdez le (1 kérés/domain). Csak akkor fut, ha a
# UA-ban hivatkozott /meres oldal már él — addig nem indítunk nagy kört.
platform_cands=()
if [ "$(date +%-d)" -le 7 ]; then
  if curl -fsS -o /dev/null --max-time 20 https://webmcp.hu/meres; then
    shopt -s nullglob
    seeds=(seeds/tier-a.txt seeds/tier-b.txt seeds/shopify-cc-*.txt)
    node prober/bin/seed.js --refresh || note "- ⚠ A seed-lista frissítése hibával állt le, a régi listával megyünk tovább."
    tag=$(for f in "${seeds[@]}"; do basename "$f" .txt; done | paste -sd+)
    platform_cands=("seeds/platform-$tag-candidates.json")
    if node prober/bin/platform.js "${seeds[@]}"; then
      note "- Havi platformkör lefutott: ${#seeds[@]} seed-lista."
    else
      note "- ⚠ A havi platformkör hibával állt le, a korábbi jelöltjeivel megyünk tovább."
    fi
  else
    note "- A havi platformkör kimaradt: a https://webmcp.hu/meres még nem válaszol."
  fi
fi

# Mérendő: minden ismert host (snapshot + katalógus) és az új jelöltek.
node -e '
const fs = require("fs");
const read = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : []);
const hosts = new Set([
  ...read("snapshot/index.json").sites.map((s) => s.host),
  ...read("web/src/data/catalog.json").entries.flatMap((e) => [e.host, ...(e.sources ?? [])]),
  ...process.argv.slice(1).flatMap((f) => read(f).map((c) => c.host)),
]);
console.log(JSON.stringify([...hosts].sort().map((host) => ({ host, url: `https://${host}`, expectTools: true }))));
' seeds/funnel-b-candidates.json "$work/bekuldes.json" "${platform_cands[@]}" > "$work/targets.json"
note "- Mérendő host: $(node -p "require('$work/targets.json').length")"

(cd prober && TIER=heti node bin/probe.js "$work/targets.json")
# Lemértük: a beküldéseket lezárjuk. Ha a mérés elhasal, nyitva maradnak, és jövő héten újra sorra kerülnek.
for n in $(node -p "require('$work/bekuldes-issues.json').map((i) => i.number).join(' ')"); do
  gh issue close "$n" --comment "Feldolgozva a $today heti mérésben." >/dev/null || note "- ⚠ A #$n beküldést nem sikerült lezárni."
done
(cd prober && node bin/export.js)

note ""
note "## Új jelöltek"
git show HEAD:web/src/data/catalog.json > "$work/catalog-before.json"
(cd web && node catalog-tool.mjs --seed)
node -e '
const fs = require("fs");
const before = new Set(JSON.parse(fs.readFileSync(process.argv[1], "utf8")).entries.map((e) => e.host));
const added = JSON.parse(fs.readFileSync("web/src/data/catalog.json", "utf8")).entries.filter((e) => !before.has(e.host));
if (!added.length) console.log("Nincs új jelölt.");
for (const e of added) {
  const s = JSON.parse(fs.readFileSync(`snapshot/sites/${e.host}.json`, "utf8"));
  const safe = (v) => v ? String(v).replace(/[\r\n]+/g, " ").replace(/[`<>@\[\]]/g, (c) => `\\${c}`).trim().slice(0, 300) : "—";
  console.log(`- **${e.host}** — ${s.toolCount} eszköz, lang=${safe(s.lang ?? "?")}, platform: ${s.platform.join("+") || "—"}\n  - cím: ${safe(s.title)}\n  - leírás: ${safe(s.description)}`);
}
if (added.length) console.log("\nReview állapotban vannak. Publikáláshoz a web/src/data/catalog.json-ban töltsd ki a nevet, a leírást, a kategóriát és a huRelevance mezőt, és állítsd published-re.");
' "$work/catalog-before.json" | tee -a "$body"
# Minden katalógusbejegyzés ikonja (az új jelölteké is); ha egy webhely nem elérhető, a régi ikon marad.
(cd web && node scripts/fetch-site-icons.mjs > "$work/icons.log" 2>&1) || note "- ⚠ Az ikonletöltés elhasalt, lásd icons.log."
note "- Ikonok: $(tail -1 "$work/icons.log")"
(cd web && node scripts/refresh-mcplist.mjs) || note "- ⚠ Az mcplist.hu katalógusa nem jött le, a kereszthivatkozások a régi másolatból készülnek."

note ""
note "## Natív ellenőrzés"
git show HEAD:web/src/data/native-audit.json > "$work/native-prev.json"
(cd web && node scripts/audit-native-webmcp.mjs > "$work/audit.log" \
  && node scripts/apply-native-audit.mjs --previous "$work/native-prev.json") | tee -a "$body"

note ""
note "## Kapu"
if { (cd prober && npm test) && (cd web && npm run gate); } > "$work/gate.log" 2>&1; then
  draft=()
  note "✅ A kapu zöld (prober + web)."
else
  draft=(--draft)
  note "❌ A kapu elbukott (prober + web), a PR piszkozat. A napló vége:"
  note '```'
  tail -40 "$work/gate.log" >> "$body"
  note '```'
fi

git add -A snapshot web/src/data web/public/site-icons seeds
if git diff --cached --quiet; then
  echo "Nincs változás, nem nyitok PR-t."
  exit 0
fi
git commit -q -m "Heti mérés $today"
git push -q -f -u origin "$branch"
gh pr create --base main --head "$branch" --title "Heti mérés $today" --body-file "$body" "${draft[@]}" \
  || gh pr edit "$branch" --body-file "$body"
