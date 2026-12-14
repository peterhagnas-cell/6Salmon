# Byggkompis

**Kalkyl, offert med digital signering, ÄTA och fakturaunderlag för hantverksföretag – från ett foto.**

Hantverkaren fotar jobbet och pratar in vad kunden vill ha. Claude (Anthropics AI) tittar på bilderna och föreslår
tidsåtgång, material med spill och vad kunden ska se i arbetsbeskrivningen. Appen prissätter allt med **företagets egna
timpriser, avgifter och materialpåslag**. Offerten skickas som en länk via SMS eller e-post, och kunden godkänner i
mobilen med ritad signatur och fyller själv i personnummer och fastighetsbeteckning för ROT/RUT. Ändringar under
jobbet hanteras som ÄTA på samma sätt. Till sist blir allt ett fakturaunderlag som förs över till Fortnox eller Visma.

Pengar och mängder räknas av vanlig, testad kod, inte av AI:n.

| Kalkyl med egna priser | Offert skickad | Kunden fyller i ROT | Kunden har godkänt | ÄTA | Fakturaunderlag |
|---|---|---|---|---|---|
| ![](docs/screenshots/1-kalkyl.png) | ![](docs/screenshots/2-offert-skickad.png) | ![](docs/screenshots/3-kund-rot-uppgifter.png) | ![](docs/screenshots/4-kund-kvitto.png) | ![](docs/screenshots/5-ata.png) | ![](docs/screenshots/6-faktura.png) |

Skärmbilderna är tagna i demoläge och visar exempeldata. Ett exempel på fakturaunderlaget som PDF finns i
[`docs/exempel-faktura.pdf`](docs/exempel-faktura.pdf).

---

## 1. Målgrupp och marknad (research, december 2026)

Byggkompis riktar sig **enbart till hantverksföretag**: målare, snickare, golvläggare, plattsättare och små byggfirmor
med 1–20 anställda.

| Kategori | Exempel | Vad de gör | Vad som saknas |
|---|---|---|---|
| Offert/projekt för hantverkare | Bygglet, Hantverksdata, Fieldly, Handyfy, Next | Offert → arbetsorder → faktura, tidrapport, ROT | Hantverkaren mäter, räknar material och skriver in allt själv. Ingen bildanalys |
| Bokföring med fakturering | Fortnox, Visma/Spiris | Faktura, reskontra, ROT/RUT-ansökan, bokföring | Ingen kalkyl av själva jobbet |
| Digital signering | Scrive, Oneflow, Zigned | Avtal med BankID | Vet inget om ROT, ÄTA eller hantverksjobb |
| AI-visualisering | GenRoom, InterioAI m.fl. | Visar rummet i ny stil | Ingen kalkyl, ingen offert |

**Luckan:** inget verktyg går från *foto + inpratad beskrivning* till *kalkyl med egna priser → offert som kunden
signerar i mobilen med ROT-uppgifter → ÄTA → fakturaunderlag*. Byggkompis ersätter **inte** bokföringen. Appen skapar
underlaget och exporterar det, så att företaget kan fortsätta använda Fortnox eller Visma.

## 2. Funktioner

**Kalkyl från foto och röst**
- 📷 Fota med mobilen (upp till 8 bilder). Bilderna krymps i telefonen så att de laddas upp snabbt och kostar mindre.
- 🎤 Prata in uppdraget (svensk taligenkänning) eller skriv. Det finns snabbval för vanliga jobb.
- 📏 Valfria mått: väggar, golv och lister räknas ut direkt och AI:n använder dina mått före sina egna uppskattningar.
- 🤖 AI:n föreslår **timmar per yrke**, **material med spill** (avrundat till hela förpackningar), **hyra** av
  ställning eller maskin när det behövs, en **arbetsbeskrivning för kunden** (t.ex. ”Täckning av golv, bredspackling
  2 ggr, målning 2 strykningar”), **förbehåll** och om ROT eller RUT gäller. Den ställer följdfrågor och kan be om fler
  bilder.
- Ingen steg-för-steg-guide och ingen verktygslista. Hantverkaren kan sitt jobb.

**Egen prislista och timdebitering**
- Timpriser per yrke (t.ex. *Snickare 650 kr exkl. moms*), avgifter (t.ex. *Framkörningsavgift 450 kr*, kan läggas på
  automatiskt), hyresartiklar som faktureras kunden (byggställning, skylift, golvslip) och egna grossistnetton för material.
- Standardpåslag på material (t.ex. 15 %) på ditt eget inköpspris. Inga butikspriser hämtas, eftersom hantverkare
  köper till nettopris hos grossist.
- AI:n får namnen i prislistan och återanvänder dem. Varje rad märks *Din prislista* eller *Uppskattat pris*, och ett
  uppskattat inköpspris sparas i prislistan med ett tryck.
- Löpande/specificerat pris eller fast pris (med andel arbete för ROT/RUT). Intern marginal (täckningsbidrag) visas bara
  för dig. Beställningslista till grossisten kan kopieras.

**Företagsprofil och villkor**
- Logotyp, org.nr (kontrolleras), momsreg.nr, F-skatt, adress, bankgiro, plusgiro, Swish och IBAN kommer automatiskt
  med på alla dokument.
- Standardvillkor med hänvisning till **Hantverkarformuläret 17** för privatpersoner och **AB 04** för företag,
  offertens giltighetstid och betalningsvillkor. Allt kan ändras.
- Nummerserier för offert och faktura. En kontroll stoppar utskick om något obligatoriskt saknas.

**Digital signering (offertgodkännande)**
- *Skicka för godkännande* skapar en unik länk. Den skickas via **SMS**, **e-post**, mobilens dela-meny eller kopieras.
  Kunden kan också signera på plats i din telefon.
- Kunden ser offerten i mobilen, kryssar i att villkoren är lästa och signerar på ett av två sätt:
  - **BankID** (när det är konfigurerat, se avsnitt 5): *Öppna BankID-appen* på samma telefon, eller en animerad
    QR-kod för BankID på en annan enhet. I appen visas offertnummer, företag, belopp att betala och dokument-ID.
    Namn och personnummer hämtas från BankID.
  - **Ritad signatur:** kunden skriver sitt namn och ritar med fingret. Kan stängas av med `ALLOW_DRAWN_SIGNATURE=0`.
  Kunden kan också avböja med ett meddelande.
- Som bevis sparas namn, tidpunkt, IP-adress, webbläsare och ett SHA-256-kontrollvärde för exakt det dokument som
  godkändes. Med BankID sparas även personnummer, BankID:s underskrift och OCSP-svar, och kontrollvärdet ingår i det
  som signeras. Med ritad signatur sparas bilden. Kunden får ett kvitto och kan spara en PDF.
- Statusen (skickad → öppnad → godkänd/avböjd) uppdateras automatiskt i appen. Med SMTP konfigurerat får företaget ett
  mejl när kunden svarar. Om offerten ändras efter utskick varnar appen och en ny version kan skickas. Den gamla länken
  återkallas då.
- Godkänd offert låser kalkylen. Ändringar görs därefter som ÄTA.

**Kunduppgifter för ROT/RUT – ifyllda av kunden**
- När offerten har ROT- eller RUT-avdrag fyller kunden själv i namn och **personnummer** (en eller två köpare, med
  kontrollsiffra), samt **fastighetsbeteckning** eller **bostadsrättsförening (org.nr) och lägenhetsnummer**.
- Uppgifterna valideras både i mobilen och på servern och förs automatiskt in i jobbet och på fakturaunderlaget.

**ÄTA-hantering**
- *Lägg till ÄTA*: ta en bild, prata in vad som ändrats och tryck *Föreslå ÄTA med AI*. Du får rubrik, beskrivning till
  kunden, påverkan på tidplanen och prissatta rader enligt prislistan.
- Skickas till kunden för godkännande på samma sätt som offerten. Godkända ÄTA följer med på fakturan.

**Fakturaunderlag**
- Godkänd offert plus godkända ÄTA, med faktisk tid om den skiljer sig från offerten. ROT/RUT med tak
  (50 000 / 75 000 kr per köpare), moms 25 %, omvänd byggmoms för företagskunder och öresavrundning.
- Förhandsgranska → Skriv ut / spara PDF, skicka via e-post och **exportera CSV** för Fortnox, Visma eller Excel.
- Ingen bokföring och ingen kundreskontra. Det sköts i bokföringsprogrammet.

## 3. Arkitektur

```
public/                 PWA (vanilla JS, ingen byggprocess)
  js/app.js             hantverkarens app: jobb, kalkyl, offert, ÄTA, faktura, inställningar
  js/sign.js            kundens signeringssida (/s/<länk>)
  js/document.js        offert/ÄTA/faktura som HTML (skärm, utskrift, PDF, mejl)
  js/store.js           inställningar (localStorage) och jobb med bilder (IndexedDB)
  shared/invoice.js     moms, ROT/RUT, tak, fast pris, marginal, validering, CSV   ← delas med servern
  shared/pricing.js     AI-förslag → rader med företagets prislista               ← delas med servern
  shared/quantities.js  spill och avrundning till hela förpackningar              ← delas med servern
  shared/validate.js    personnummer, org.nr, fastighetsbeteckning (Luhn)         ← delas med servern
server/                 Node 22 + Express
  app.js                API: analyze, ata, shares (skicka/status/återkalla), public sign/decline, email
  lib/shares.js         SQLite (node:sqlite) för skickade dokument och signaturer, gallring
  lib/bankid.js         BankID RP API v6 (mTLS, sign/collect/cancel, animerad QR) + demoklient
  ai/claude.js          Claude-anrop: modell per uppgift, eskalering, bilder + strukturerat JSON-svar
  ai/schemas.js         Zod-scheman för kalkylförslag och ÄTA
  ai/prompts.js         systemprompter (svenska, yrkeskalkylator)
  ai/mock.js            demoläge utan API-nyckel
```

- **AI:** *structured outputs*, så svaret alltid följer JSON-schemat. Modellen väljs per uppgift:

  | Uppgift | Standardmodell | Effort | Miljövariabel |
  |---|---|---|---|
  | Kalkyl från foto | `claude-haiku-5-5` | `high` | `CLAUDE_MODEL_ANALYZE` |
  | ÄTA | `claude-haiku-5-5` | `medium` | `CLAUDE_MODEL_ATA` |
  | Eskalering | `claude-sonnet-5-5` | samma | `CLAUDE_MODEL_ESCALATE` (`none` stänger av) |

  Om Haiku-svaret är oanvändbart görs **ett** nytt försök med eskaleringsmodellen. Oanvändbart betyder ett avböjt
  svar, ett avbrutet svar, JSON som inte följer schemat eller en kalkyl utan både timmar och material. Nätverksfel,
  felaktig nyckel och överbelastning (429) eskaleras inte. Kostnaden för båda anropen loggas. Sonnet 5.5 och Opus 5.5
  skickas med serverns reservmodell (`fallbacks: "default"`). Haiku 5.5 har ingen sådan, och där sköter eskaleringen
  det. `CLAUDE_MODEL` sätter båda uppgifterna på en gång.
- **Data:** jobb, bilder och prislista finns i hantverkarens telefon. Bara dokument som skickas till kund lagras på
  servern (SQLite), utan interna marginaler och utan bilder. Hantverkaren når status med en hemlig ägarnyckel och kunden
  med en separat slumpad länk.
- **API-nyckeln finns bara på servern.** Skydd: valfri åtkomstkod (`APP_ACCESS_CODE`), begränsning per IP, validering av
  all indata och kontroll att signaturen verkligen är en PNG. En offert kan inte signeras två gånger, och inte efter att
  den återkallats eller gått ut.

## 4. Kom igång lokalt

Kräver Node 22.13 eller senare (för inbyggda `node:sqlite`).

```bash
npm install
```

```bash
npm start
```

Öppna http://localhost:3000. Utan API-nyckel körs **demoläge** med exempeldata, så att du kan klicka igenom hela
flödet gratis. Öppna offertlänken i ett annat fönster för att se kundens sida.

För riktig AI: logga in i Claude Console (https://platform.claude.com), skapa en API-nyckel under *Settings → API keys*
och sätt en utgiftsgräns. Starta sedan så här:

```bash
ANTHROPIC_API_KEY=sk-ant-... APP_ACCESS_CODE=valfri-kod npm start
```

Se `.env.example` för alla inställningar (`DATA_DIR`, `PUBLIC_URL`, `RETENTION_DAYS`, `SMTP_*` m.fl.).

## 5. Driftsättning

Kamera, mikrofon och installation på hemskärmen kräver **HTTPS**. Det ingår i alla alternativ nedan. Signerade
dokument sparas i SQLite, så **servern behöver en beständig disk**.

**A. Render (enklast, ca 7 USD/mån + 0,25 USD/GB disk):**
1. Pusha repot till GitHub.
2. På render.com: *New → Blueprint* och välj repot. `render.yaml` skapar tjänsten och en disk på 1 GB monterad
   på `/var/data`.
3. Fyll i `ANTHROPIC_API_KEY` och sätt `PUBLIC_URL` till appens adress (t.ex. `https://byggkompis.onrender.com`).
   `APP_ACCESS_CODE` genereras automatiskt och visas under *Environment*.
4. Öppna adressen i mobilen, ange åtkomstkoden under *Inställningar*, fyll i företagsprofil och prislista, och välj
   *Lägg till på hemskärmen*.

**B. Docker på egen server (VPS, t.ex. Hetzner eller DigitalOcean, ca 5–6 €/mån):**

```bash
docker build -t byggkompis .
```

```bash
docker run -d --restart unless-stopped -p 3000:3000 -v byggkompis-data:/app/data --env-file .env byggkompis
```

Lägg en omvänd proxy med automatiskt TLS framför, t.ex. Caddy: `offert.mittforetag.se { reverse_proxy localhost:3000 }`.
Säkerhetskopiera volymen (`byggkompis.sqlite`) regelbundet.

**C. Fly.io / Railway:** Dockerfilen fungerar direkt. Montera en volym på `/app/data` och sätt samma miljövariabler
som secrets.

### BankID

Kunden behöver inte registrera sig. Den som driver appen tecknar **ett** avtal och får ett RP-certifikat (`.p12`) som
alla företag i appen delar. Appen pratar direkt med BankID:s RP API v6 över ömsesidig TLS. Två vägar:

| Väg | Kostnad (ungefär) | Kommentar |
|---|---|---|
| **Egen bank** (t.ex. Nordea, SEB, Handelsbanken, Swedbank) | 500–1 500 kr/mån + ev. per signering | Kräver svenskt org.nr. Tar 1–4 veckor. |
| **Ombud/reseller** som utfärdar RP-certifikat | ca 1–3 kr per signering, ofta utan fast avgift | Snabbare start. Fråga uttryckligen efter *RP-certifikat för BankID:s API* – leverantörer som bara erbjuder OIDC passar inte utan en annan koppling. |

1. Prova utan avtal: `BANKID_DEMO=1 npm start`. En låtsasklient signerar efter ett par sekunder (inget juridiskt värde).
2. Testa mot BankID:s testmiljö: hämta det publika testcertifikatet (`FPTestcert….p12`, lösenord `qwerty123`)
   och CA-filen för testmiljön från developers.bankid.com, och skaffa ett test-BankID i BankID-appen.

   ```bash
   BANKID_ENV=test BANKID_PFX_FILE=./certs/FPTestcert.p12 BANKID_PFX_PASSPHRASE=qwerty123 BANKID_CA_FILE=./certs/test-ca.pem npm start
   ```

3. Skarp drift: `BANKID_ENV=prod` med certifikatet från banken eller ombudet och produktionens CA-fil. Lägg filerna på
   servern (t.ex. på disken i `/var/data/certs`, aldrig i git) och lösenordet som secret.

Utan `BANKID_PFX_FILE` och utan `BANKID_DEMO` visas bara ritad signatur. Med BankID påslaget är det förvalt, och
kunden kan byta till ritad signatur så länge `ALLOW_DRAWN_SIGNATURE` inte är `0`. Ett påbörjat BankID-uppdrag
sparas i serverns minne i 5 minuter, vilket är en anledning till att bara köra en instans.

**Efter driftsättning:**
- Sätt en månadsgräns för utgifter i Claude Console (*Settings → Limits*).
- Sätt BankID-variablerna enligt ovan om du vill erbjuda BankID.
- Sätt `SMTP_*` (t.ex. Brevo, Postmark eller företagets mejlserver) så kan länkar och fakturor skickas från servern och
  företaget få mejl när kunden godkänt. Mejl till företaget skickas till e-postadressen i företagsprofilen.
- Kör bara en instans. SQLite-filen ska inte delas mellan flera servrar.

## 6. Kostnadsuppskattning

Antaganden: Anthropics listpriser per miljon tokens (in/ut): Claude Haiku 5.5 0,10/0,50 USD, Claude Sonnet 5.5
2/10 USD och Claude Opus 5.5 4/20 USD. Kursen antas vara 1 USD ≈ 10 kr, så kontrollera aktuell kurs. Servern loggar
den uppskattade kostnaden för varje anrop (`[analyze] … cost≈$0.006`), så kalkylen kan stämmas av mot verkliga
siffror efter första veckan.

| Anrop | Vad som går åt | Haiku 5.5 (standard) | Om det eskaleras till Sonnet 5.5 |
|---|---|---|---|
| Kalkyl (3 bilder) | ~8–12 k tokens in, ~6–15 k ut (svar + tänkande) | **0,004–0,009 USD (≈ 0,05–0,10 kr)** | + 0,08–0,17 USD (≈ 1–2 kr) |
| Uppdatering efter följdfrågor | som kalkyl + tidigare förslag | 0,004–0,009 USD | som ovan |
| ÄTA (1–2 bilder) | ~3–6 k in, ~2–6 k ut | **0,001–0,004 USD (≈ 0,01–0,04 kr)** | + 0,03–0,07 USD |
| Signering, status, faktura, CSV | ingen AI | 0 | 0 |
| **Typiskt jobb** (kalkyl + 1 uppdatering + 1 ÄTA) | | **≈ 0,01–0,02 USD (0,1–0,2 kr)** | |

Med eskalering i ungefär vart tionde anrop (antagande – se hur ofta `escalated` syns i loggen) blir ett typiskt jobb
**≈ 0,3–0,7 kr**. Samma jobb kostar 3,5–8,5 kr med Opus 5.5 genomgående.

| Scenario | Jobb/mån | AI | Drift | BankID (ombud, ~2 kr/st) | **Totalt/mån** |
|---|---|---|---|---|---|
| Enmansföretag | 20 | < 15 kr | 70 kr | ~60 kr | **≈ 150 kr** |
| Firma med 5 hantverkare | 100 | 30–70 kr | 70–100 kr | ~300 kr | **≈ 400–470 kr** |
| SaaS, 200 företag | 4 000 | 1 200–2 800 kr | 250–600 kr | 8 000–12 000 kr (eller bankavtal) | **≈ 9 500–15 500 kr** |

BankID-raden räknar med en offert och en halv ÄTA per jobb. Med eget bankavtal blir det i stället en fast månadsavgift
som lönar sig vid större volym. Övriga kostnader: domän ca 150 kr/år och SMTP 0–150 kr/mån. SMS skickas från
hantverkarens egen telefon och kostar inget extra. Ett SMS-API (t.ex. 46elks, ca 0,5 kr/SMS) kan läggas till.

**Prissättning som SaaS:** AI-kostnaden är nu försumbar. Det som kostar är drift och BankID. Med 299–499 kr per
användare och månad blir marginalen god. Konkurrerande hantverkarsystem kostar ofta 300–800 kr per användare och månad.

**Kvalitet före pris:** om kalkylerna från Haiku blir för grova för dina jobb, sätt `CLAUDE_MODEL_ANALYZE=claude-sonnet-5-5`
(≈ 1–2 kr per kalkyl) och behåll Haiku för ÄTA. Prova på 10–20 riktiga jobb innan du bestämmer dig.

## 7. Nästa steg (inte byggt ännu)

- **BankID är byggt men inte provat mot BankID:s riktiga test- eller produktionsmiljö** (bara mot en lokal server
  som följer API:t och mot demoklienten). Gör det första gången med testcertifikatet enligt avsnitt 5.
- **Konton och molnsynk** så att flera i företaget delar jobb och prislista (i dag ligger de i en telefon).
- **ROT-fil till Skatteverket** (XML) och direktexport till Fortnox/Visma via deras API i stället för CSV.
- SMS-utskick från servern, påminnelse till kund som inte svarat, och kundens kopia som PDF via mejl.
- Grov uppskattning: 5–8 veckors utveckling för en erfaren utvecklare till en skarp, säljbar produkt med konton.

## 8. Tester

```bash
npm test
```

57 enhets- och API-tester. De täcker:
- **Beräkningar:** spill och avrundning, prissättning med egen prislista, materialpåslag, ROT/RUT med tak och två
  köpare, fast pris, omvänd moms, öresavrundning, marginal, obligatoriska fält och CSV.
- **Kontroller:** personnummer, samordningsnummer, org.nr och fastighetsbeteckning.
- **Claude-integrationen** mot en låtsasklient: bildanrop, JSON-schema, modell per uppgift, eskalering från Haiku till
  Sonnet vid oanvändbart svar, avböjd förfrågan eller trasig JSON, och att nätverksfel inte eskaleras.
- **BankID:** QR-koden enligt specifikationen, och den riktiga klienten mot en lokal HTTPS-server med ömsesidig TLS och
  egna testcertifikat. Hela API-flödet testas också: start, väntande QR, klart, avbrutet, återkallad offert mitt i
  signeringen, dubbel signering, och att ritad signatur kan stängas av.
- **Skicka och signera:**
  - utskick, kundvy utan marginal, signering med ROT-uppgifter och BRF;
  - avböja, återkalla, utgången länk, dubbel signering och felaktig signatur;
  - gallring, e-post och begränsning per IP.

```bash
npm run test:e2e
```

End-to-end-testet kör två webbläsare i Chromium: hantverkarens mobil och kundens mobil. Det går igenom:
1. Företagsprofil med logga och egen prislista.
2. Nytt jobb med foto och mått, AI-kalkyl och svar på följdfrågor.
3. Kalkyl med eget timpris, där summan kontrolleras mot den delade beräkningskoden.
4. Offert som skickas som länk.
5. Kunden öppnar länken, får fel för ogiltigt personnummer, fyller i ROT-uppgifter, byter från BankID till ritad
   signatur och godkänner.
6. Statusen och ROT-uppgifterna kommer tillbaka till hantverkaren och kalkylen låses.
7. ÄTA med AI, som kunden godkänner med BankID (demoklienten): länken till BankID-appen och QR-koden.
8. Faktura med ÄTA och faktisk tid, PDF och CSV-export.

Testet underkänns om någon av webbläsarna loggar ett fel. Med `SCREENSHOTS=mapp` sparas skärmbilder och en PDF.

## 9. Viktigt att känna till

- **ROT/RUT-reglerna** gäller 2026 (ROT 30 %, max 50 000 kr; RUT 50 %, max 75 000 kr inklusive ROT; endast arbete).
  De ligger i `public/shared/invoice.js` (`TAX_RULES`) och behöver ses över vid varje årsskifte mot skatteverket.se.
- **AI:ns timmar och mängder är förslag.** Hantverkaren ansvarar för kalkylen. Appen visar vilka priser som är
  uppskattade och flaggar arbeten som kräver behörighet (el, våtrum).
- **Integritet (GDPR):**
  - Bilder skickas till Anthropic vid analys.
  - Kundens personnummer och fastighetsuppgifter sparas på servern tillsammans med signaturen, så att godkännandet kan
    bevisas. De gallras efter `RETENTION_DAYS` (standard 365 dagar).
  - Företaget är personuppgiftsansvarigt. Inför skarp drift behövs integritetspolicy, personuppgiftsbiträdesavtal med
    driftleverantören och Anthropic, och en rutin för säkerhetskopior.
