# Byggkompis

**Fota rummet, säg vad du vill göra och få inköpslista, priser i närheten, arbetssteg samt offert eller faktura.**

Byggkompis är en mobilanpassad webbapp (PWA, kan installeras på hemskärmen) för privatpersoner och hantverkare.
Claude (Anthropics AI) tittar på bilderna, räknar fram mängder och planerar arbetet. Pengar och mängder räknas
sedan av vanlig, testad kod, inte av AI:n.

| Översikt och följdfrågor | Inköpslista | Priser | Offert | Faktura (PDF) |
|---|---|---|---|---|
| ![](docs/screenshots/1-oversikt.png) | ![](docs/screenshots/2-inkopslista.png) | ![](docs/screenshots/3-priser.png) | ![](docs/screenshots/4-offert.png) | ![](docs/screenshots/5-faktura-pdf.png) |

Skärmbilderna är tagna i demoläge och visar exempeldata.

---

## 1. Befintliga alternativ (research, december 2026)

| Kategori | Exempel | Vad de gör | Vad som saknas |
|---|---|---|---|
| AI-visualisering | GenRoom, InterioAI, RenoLens, Reni, Pilt | Fota rummet och se det i ny stil | Ingen materiallista med mängder, inga priser, inga arbetssteg, ingen offert |
| Offert/projekt för hantverkare | Bygglet, Hantverksdata (~5 000 företag), Fieldly, Handyfy, Next | Offert → arbetsorder → faktura, tidrapport, ROT | Man måste själv mäta, räkna material och skriva in allt. Ingen bildanalys |
| Bokföring med fakturering | Fortnox, Spiris, Lundify (från 149 kr/mån) | Faktura, ROT/RUT-ansökan, bokföring | Ingen planering av själva jobbet |
| Butikernas egna kalkylatorer | Färg-/golvkalkylatorer hos kedjorna | Mängd för en produkt | Bara en kedja, ingen helhet |

**Lucka på marknaden:** ingen av dem går hela vägen från *foto + beskrivning* till *mängder med spill → priser i
närheten → steg-för-steg → offert/faktura med ROT/RUT*. Det är den luckan Byggkompis fyller. Den ersätter inte
Fortnox eller Bygglet för bokföring, men kan bli ingången som skapar underlaget.

## 2. Funktioner (det som finns i prototypen)

**Båda lägena**
- 📷 Fota med kameran eller välj bilder, upp till 8 per analys. Bilderna krymps i telefonen (max 1568 px) så de laddas upp snabbare och kostar mindre.
- 🎤 Prata in (svensk taligenkänning i webbläsaren) eller skriv vad du vill göra. Det finns snabbval för vanliga jobb.
- 📏 Valfri måttguide: med längd, bredd, takhöjd, dörrar och fönster räknas vägg-, golv- och listytor ut direkt. AI:n använder alltid dina mått före sina egna uppskattningar och visar varje mått som *uppmätt*, *uppskattat* eller *antagande*.
- 🤖 AI-analys för alla typer av hantverksjobb: vad den ser på bilderna, material, verktyg (om du vill ha dem), arbetssteg med tider och tips, säkerhet, regler och om ROT eller RUT gäller.
- ❓ AI:n ställer följdfrågor och kan be om fler bilder ("hela väggen med tumstock i bild"). Du svarar eller fotar och trycker sedan på *Uppdatera förslaget*.
- 🧮 Spill och avrundning är deterministisk kod. AI:n anger nettobehovet, och appen lägger på spill med ett golv per kategori (färg 10 %, golv 10 %, tapet 15 % …) och avrundar uppåt till hela förpackningar. Du kan ändra nettobehovet och då räknas allt om.
- 🛒 Priser i närheten: Claude söker på webben (webbsökning med din ort) efter byggvaruhus och färgbutiker. Du ser billigast totalt, summan per butik och upp till 3 erbjudanden per vara med länkar.
- ✅ Arbetssteg att bocka av med en förloppsindikator. Inköpslistan kan bockas av, skrivas ut, delas eller kopieras.
- 💾 Projekten sparas lokalt i telefonen (IndexedDB) och appen fungerar offline förutom AI-anropen.

**Företagsläge** (växla uppe till höger)
- Offert och faktura ur samma projekt, med nummerserier.
- Prissättning: **timmar × timpris** eller **fast totalsumma** (med andel arbete för ROT/RUT).
- **Marginal**: påslag på material i procent, plus en intern beräkning av bruttovinst utifrån din egen timkostnad. Den syns aldrig för kunden.
- **ROT 30 % / RUT 50 %** på arbetskostnad inkl. moms, med tak (50 000 / 75 000 kr per köpare och år), två köpare och kundens kvarvarande utrymme. Moms 25 %, öresavrundning.
- Kund som är företag ger möjlighet till **omvänd byggmoms**. Då blir momsen 0 och ROT stängs av automatiskt.
- Visning: specificerade rader eller **bara totalsumma** (arbetskostnaden visas ändå när ROT gäller, eftersom Skatteverket kräver det).
- En kontroll av obligatoriska uppgifter varnar om t.ex. momsreg.nr, personnummer eller fastighetsbeteckning saknas.
- **Förhandsgranska → Skriv ut / Spara PDF → Mejla.** Mejl skickas via serverns SMTP om det är konfigurerat, annars öppnas din egen mejlapp.

### Medvetna avgränsningar (förslag till nästa version)
- Inga användarkonton eller molnsynk. Data finns bara i enheten.
- Inga riktiga butiks-API:er. Priserna kommer från webbsökning, kan vara inaktuella och visar inte lagerstatus. Appen säger det tydligt.
- Ingen automatisk ROT-ansökan (XML-fil till Skatteverket), ingen OCR med kontrollsiffra, ingen export till Fortnox eller Visma.
- Ingen inbyggd PDF-bilaga i mejlet. Mejlet skickas som HTML, och vid mejl via egen app sparar man PDF och bifogar den själv.

## 3. Arkitektur

```
public/                 PWA (vanilla JS, ingen byggprocess)
  js/app.js             vyer, routing, händelser
  js/images.js          krymper bilder i webbläsaren
  js/speech.js          svensk taligenkänning (Web Speech API)
  js/document.js        offert/faktura som HTML (skärm, utskrift, mejl)
  js/store.js           localStorage + IndexedDB
  shared/quantities.js  spill, avrundning, rumsytor        ← delas med servern
  shared/invoice.js     moms, ROT/RUT, tak, marginal        ← delas med servern
server/                 Node 22 + Express
  app.js                API: /api/analyze, /api/prices, /api/email, /api/config
  ai/claude.js          Claude-anrop (bild + strukturerat JSON-svar, webbsökning)
  ai/schemas.js         Zod-scheman för planen och prisrapporten
  ai/prompts.js         systemprompter (svenska, byggregler)
  ai/mock.js            demoläge utan API-nyckel
```

- **Bildanalys:** `claude-opus-5-5` med adaptivt tänkande (effort `high`) och *structured outputs*, så svaret alltid följer JSON-schemat. Serverns reservmodell (`fallbacks: "default"`) tar över om modellen avböjer.
- **Prissökning:** Claude med verktyget `web_search` (ort som `user_location`, max 8 sökningar) och ett strikt verktyg `report_prices` för resultatet. Hanterar `pause_turn` och flera omgångar.
- **API-nyckeln finns bara på servern.** Webbläsaren pratar med din server, aldrig direkt med Anthropic.
- **Skydd:** valfri åtkomstkod (`APP_ACCESS_CODE`), begränsning per IP, validering av all indata, max storlek på bilder. E-post via servern är avstängd om ingen åtkomstkod finns, så servern inte kan missbrukas för spam.

## 4. Kom igång lokalt

Kräver Node 20 eller senare.

```bash
npm install
```

```bash
npm start
```

Öppna http://localhost:3000. Utan API-nyckel körs **demoläge** med exempeldata, så att du kan klicka igenom allt gratis.

För riktig AI: skapa en API-nyckel på https://platform.claude.com (Settings → API keys, lägg in betalkort och en
utgiftsgräns) och starta så här:

```bash
ANTHROPIC_API_KEY=sk-ant-... APP_ACCESS_CODE=valfri-kod npm start
```

Se `.env.example` för alla inställningar.

## 5. Driftsättning

Kamera, mikrofon, platstjänst och installation på hemskärmen kräver **HTTPS**. Det ingår hos alla alternativ nedan.

**A. Render (enklast, ca 7 USD/mån):**
1. Pusha repot till GitHub.
2. På render.com: *New → Blueprint* och välj repot (`render.yaml` finns med).
3. Fyll i `ANTHROPIC_API_KEY`. `APP_ACCESS_CODE` genereras automatiskt och visas under *Environment*.
4. Öppna adressen på telefonen, ange åtkomstkoden under *Inställningar* och välj *Lägg till på hemskärmen*.

**B. Docker på egen server (VPS, t.ex. Hetzner eller DigitalOcean, ca 5–6 €/mån):**

```bash
docker build -t byggkompis .
```

```bash
docker run -d --restart unless-stopped -p 3000:3000 --env-file .env byggkompis
```

Lägg en omvänd proxy med automatiskt TLS framför, t.ex. Caddy: `byggkompis.example.se { reverse_proxy localhost:3000 }`.

**C. Fly.io / Railway:** Dockerfilen fungerar direkt. Sätt samma miljövariabler som secrets.

**Efter driftsättning:**
- Sätt en månadsgräns för utgifter i Claude Console (Settings → Limits).
- Om offerter ska mejlas från servern: sätt `SMTP_*`, t.ex. via Brevo, Postmark eller företagets egen mejlserver.
- För App Store eller Google Play kan PWA:n paketeras med Capacitor eller PWABuilder. Apple tar 99 USD/år och Google 25 USD en gång.

## 6. Kostnadsuppskattning

Antaganden: Anthropics listpriser för Claude Opus 5.5 är 4 USD per miljon tokens in och 20 USD per miljon tokens ut,
och webbsökning kostar 10 USD per 1 000 sökningar. Kursen antas vara 1 USD ≈ 10 kr, så kontrollera den aktuella kursen.
Servern loggar den uppskattade kostnaden för varje anrop (`[analyze] … cost≈$0.18`), så kalkylen kan stämmas av mot
verkliga siffror efter första veckan.

| Anrop | Vad som går åt | Kostnad per anrop |
|---|---|---|
| Analys (3 bilder) | ~8–12 k tokens in, ~6–15 k ut (svar + tänkande) | **0,15–0,35 USD (≈ 1,5–3,5 kr)** |
| Uppdatering efter svar | som analys + tidigare plan | 0,15–0,35 USD |
| Prissökning (~8 rader) | 5–8 sökningar + 40–120 k tokens sökresultat in | **0,30–0,70 USD (≈ 3–7 kr)** |
| **Typiskt projekt** (analys + 1 uppdatering + priser) | | **≈ 0,60–1,40 USD (6–14 kr)** |

| Scenario | Projekt/mån | AI | Drift | **Totalt/mån** |
|---|---|---|---|---|
| Ett hantverksföretag (pilot) | 50 | 30–70 USD | 7 USD | **≈ 400–800 kr** |
| Litet företag med 5 montörer | 250 | 150–350 USD | 7–25 USD | **≈ 1 600–3 800 kr** |
| Publik app, 1 000 aktiva användare | 3 000 | 1 800–4 200 USD | 25–50 USD | **≈ 18 000–43 000 kr** |

Övriga kostnader: domän ca 150 kr/år, SMTP 0–150 kr/mån och apputgivning enligt ovan.

**Sätt att sänka kostnaden:** sätt `CLAUDE_MODEL=claude-sonnet-5-5` (hälften av Opus-priset per token; testa då
kvaliteten på dina vanligaste jobb), låt prissökningen vara frivillig (det gör den redan) och cacha priser per ort och
vara i 24 h. För en publik app bör en prenumeration (t.ex. 49–99 kr/mån för privat, 299–499 kr/mån för företag)
eller ett tak på antal analyser per användare täcka AI-kostnaden.

**Vidareutveckling till skarp produkt** (konton och molnsynk, ROT-fil till Skatteverket, Fortnox-export, OCR,
butiksintegrationer, appbutiker, GDPR-dokumentation): räkna grovt med 6–12 veckors utveckling för en erfaren utvecklare.

## 7. Tester

```bash
npm test
```

31 enhets- och API-tester: spill och avrundning, rumsytor, moms, ROT/RUT inklusive tak och två köpare, fast pris,
omvänd moms, öresavrundning, marginal, obligatoriska fakturafält, Claude-integrationen mot en låtsasklient
(bildanrop, JSON-schema, avböjd förfrågan, trasigt svar, `pause_turn`, webbsökning, maxantal omgångar), validering,
åtkomstkod, e-post och begränsning per IP.

```bash
npm run test:e2e
```

Ett end-to-end-test i Chromium med mobilskärm går igenom hela flödet: foto → mått → analys → svar på följdfråga →
inköpslista (ändra mängd) → priser → arbetssteg → företagsläge → offert med ROT → faktura med fast pris och bara
totalsumma → omvänd moms → omladdning (data finns kvar). Testet underkänns om webbläsaren loggar något fel.
Med `SCREENSHOTS=mapp` sparas skärmbilder och en PDF-faktura.

## 8. Viktigt att känna till

- **ROT/RUT-reglerna** gäller 2026 (ROT 30 %, max 50 000 kr; RUT 50 %, max 75 000 kr inklusive ROT; endast arbete).
  De ligger i `public/shared/invoice.js` (`TAX_RULES`) och behöver ses över varje årsskifte mot skatteverket.se.
- **AI:ns mängder och råd är förslag.** Mät själv innan du beställer stora mängder. El-arbete kräver registrerat
  elinstallationsföretag och våtrum bör göras av certifierat företag. Appen flaggar sådant med *Kräver fackman*.
- **Integritet:** bilder skickas till Anthropic vid analys. Kunduppgifter och personnummer sparas bara i telefonen och
  lämnar den bara om du mejlar via servern. Vid publik lansering behövs integritetspolicy och personuppgiftsbiträdesavtal.
