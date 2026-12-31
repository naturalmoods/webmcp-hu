# ops: heti automatikus mérés

Az `ops/heti.sh` hetente (hétfő hajnalban) a homelabon fut, és **PR-t nyit a `main`-re**.
Kint semmi nem változik, amíg a PR-t nem mergeled.

1. **Felderítés:** webmcp.com + GitHub-kereső (`funnel-b.js`). Minden hónap első hetében
   a platformkör is lefut a seed-listákon (~37 ezer domain, ~2,5 óra), de csak akkor, ha
   a `https://webmcp.hu/meres` már válaszol.
2. **Újramérés:** minden ismert host és új jelölt a shimes proberrel, majd `export.js` → `snapshot/`.
3. **Új jelöltek:** a katalógusba `review` állapotban kerülnek. A PR leírása a mért
   címet és leírást is mutatja, a nevet, a leírást és a kategóriát kézzel kell kitölteni.
4. **Natív ellenőrzés:** `audit-native-webmcp.mjs`, majd `apply-native-audit.mjs --previous`.
   Egy publikált oldal **két egymás utáni** „betöltött, de nincs eszköz” mérés után kerül le.
   A timeout, a robots-tiltás és a HTTP-hiba nem számít bele, de 21 napnál régebbi
   utolsó megerősítés után az is leveszi (`web/scripts/native-audit-policy.mjs`).
5. **Testvéroldal:** a `web/scripts/refresh-mcplist.mjs` letölti az mcplist.hu publikált tételeit a kereszthivatkozásokhoz.
6. **Kapu:** a prober tesztjei (`cd prober && npm test`) és a web kapuja (`npm run gate`).
   Ha elbukik, a PR piszkozatként nyílik meg, a napló végével.

Telepítés a homelabon (egyszer):

```bash
git clone https://github.com/naturalmoods/webmcp-hu ~/webmcp-hu && cd ~/webmcp-hu
git config user.name naturalmoods
git config user.email 129764870+naturalmoods@users.noreply.github.com
gh auth login && gh auth setup-git            # push és PR-nyitás
(cd web && npx playwright install --with-deps chromium)
# A mérési adatbázis és a seed-listák nincsenek a repóban, a laptopról kell átmásolni:
#   data/webmcp.sqlite, seeds/tier-a.txt, seeds/tier-b.txt, seeds/shopify-cc-*.txt
mkdir -p ~/.config/systemd/user && cp ops/webmcp-heti.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now webmcp-heti.timer
loginctl enable-linger "$USER"                 # bejelentkezés nélkül is fusson
```

Ha a `node` mise-ből vagy nvm-ből jön, a systemd nem látja. Ilyenkor
`systemctl --user edit webmcp-heti.service`, és add meg: `Environment=PATH=…`.
Kézi indítás: `systemctl --user start webmcp-heti`, napló: `journalctl --user -u webmcp-heti`.
