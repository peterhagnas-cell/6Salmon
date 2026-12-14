// End-to-end test: starts the server in demo mode and drives the UI in Chromium
// through the whole business flow: company profile and price list → photo →
// AI calculation → questions → kalkyl → offert sent as a link → the customer
// signs with ROT details and a drawn signature → ÄTA approved with (demo) BankID →
// fakturaunderlag with ÄTA, actual hours, CSV and PDF.
// Run: npm run test:e2e   (SCREENSHOTS=dir to save images)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../../server/app.js';
import { createMockAI } from '../../server/ai/mock.js';
import { createDemoBankId } from '../../server/lib/bankid.js';
import { roomAreas, enrichMaterials } from '../../public/shared/quantities.js';
import { linesFromPlan } from '../../public/shared/pricing.js';
import { calculateDocument, kr } from '../../public/shared/invoice.js';
import { DEFAULT_SETTINGS } from '../../public/js/store.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const SHOTS = process.env.SCREENSHOTS;
let server; let base; let browser; let ctx; let page; const errors = [];

const hideToast = (p) => p.evaluate(() => { const t = document.querySelector('#toast'); if (t) t.hidden = true; });

async function shot(p, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await hideToast(p);
  await p.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
}

/** Phone-sized screenshot for the README, scrolled to a heading. */
async function docShot(p, name, locator) {
  if (!SHOTS) return;
  await hideToast(p);
  if (locator) await locator.evaluate((el) => { el.scrollIntoView({ block: 'start' }); window.scrollBy(0, -72); });
  else await p.evaluate(() => window.scrollTo(0, 0));
  await p.waitForTimeout(150);
  fs.mkdirSync(path.join(SHOTS, 'docs'), { recursive: true });
  await p.screenshot({ path: path.join(SHOTS, 'docs', `${name}.png`) });
}

function watch(p, label) {
  p.on('pageerror', (e) => errors.push(`${label} pageerror: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(`${label} console: ${m.text()}`); });
  p.on('dialog', (d) => d.accept());
}

before(async () => {
  const app = createApp({ ai: createMockAI({ delayMs: 150 }), bankid: createDemoBankId({ user: { personalNumber: '198112189876', name: 'Anna Svensson' } }), rateLimit: { max: 1000, windowMs: 60_000 } });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
  ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1, locale: 'sv-SE', acceptDownloads: true });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  page = await ctx.newPage();
  watch(page, 'hantverkare');
});

after(async () => {
  await browser?.close();
  server?.close();
});

async function makeJpeg() {
  const p = await browser.newPage({ viewport: { width: 400, height: 300 } });
  await p.setContent('<div style="width:400px;height:300px;background:linear-gradient(#d9d4cb,#b8ad9c)"><div style="margin:60px;width:120px;height:200px;background:#fff"></div></div>');
  const buf = await p.screenshot({ type: 'jpeg' });
  await p.close();
  return buf;
}

async function drawSignature(p) {
  await p.locator('#sig').scrollIntoViewIfNeeded();
  const box = await p.locator('#sig').boundingBox();
  await p.mouse.move(box.x + 30, box.y + 120);
  await p.mouse.down();
  for (let i = 1; i <= 12; i += 1) await p.mouse.move(box.x + 30 + i * 20, box.y + 120 - Math.sin(i / 2) * 50, { steps: 3 });
  await p.mouse.up();
}

/** The customer opens the link on their own phone (separate browser context). */
async function customerPage(url) {
  const cctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1, locale: 'sv-SE', isMobile: true, hasTouch: true });
  const p = await cctx.newPage();
  watch(p, 'kund');
  await p.goto(url);
  return p;
}

const setField = async (label, value) => { await page.getByLabel(label, { exact: true }).fill(value); };

// What the offer should come to, computed with the same shared code and the
// demo AI's numbers. Målare is set to 620 kr/h in the test.
async function expectedOffer() {
  const measurements = { length: 4, width: 3, height: 2.5, doors: 1, windows: 1 };
  Object.assign(measurements, roomAreas(measurements));
  const { plan } = await createMockAI({ delayMs: 0 }).analyze({ measurements, answers: [{ question: 'x', answer: 'y' }] });
  plan.materials = enrichMaterials(plan.materials);
  const priceList = structuredClone(DEFAULT_SETTINGS.priceList);
  priceList.laborRates[0].price = 620;
  const lines = linesFromPlan(plan, priceList);
  return { plan, calc: calculateDocument({ sections: [{ title: 'x', lines }], materialMarkupPercent: 15, deduction: 'ROT', buyers: 1 }) };
}

test('företagsflöde: kalkyl → signerad offert med ROT → ÄTA → fakturaunderlag', async () => {
  const expected = await expectedOffer();

  // ---- 1. Start and onboarding ----
  await page.goto(base);
  await page.getByText('Demoläge').waitFor();
  await page.getByRole('heading', { name: 'Kom igång' }).waitFor();
  await shot(page, '01-start');

  // ---- 2. Company profile and price list ----
  await page.getByRole('link', { name: 'Gå till Inställningar' }).click();
  await setField('Företagsnamn', 'Målarfirman Andersson AB');
  await setField('Organisationsnummer', '556036-0793');
  await page.getByLabel('Organisationsnummer', { exact: true }).blur();
  await page.getByText('✔ Giltigt').waitFor();
  await setField('Momsreg.nr', 'SE556036079301');
  await setField('Telefon', '070-123 45 67');
  await setField('Adress', 'Verkstadsgatan 4\n753 23 Uppsala');
  await setField('E-post', 'info@exempel.se');
  await setField('Bankgiro', '123-4567');
  await setField('Swish', '123 456 78 90');
  await page.getByLabel('Godkänd för F-skatt').check();
  const jpeg = await makeJpeg();
  await page.locator('input[data-action="pick-logo"]').setInputFiles({ name: 'logo.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await page.locator('img.logo-preview').waitFor();
  await page.locator('[data-bind-settings="priceList.laborRates.0.price"]').fill('620');
  await page.getByRole('button', { name: '✔ Prislistan stämmer' }).click();
  await page.getByText('✔ Prislistan är genomgången.').waitFor();
  await shot(page, '02-installningar');

  await page.getByRole('link', { name: /Jobb/ }).first().click();
  await page.getByRole('heading', { name: 'Från foto till signerad offert' }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Kom igång' }).count(), 0, 'onboarding done');

  // ---- 3. New job ----
  await page.getByRole('link', { name: /Nytt jobb/ }).first().click();
  const createBtn = page.getByRole('button', { name: /Skapa kalkyl/ });
  assert.equal(await createBtn.isDisabled(), true, 'needs a photo first');
  await page.locator('input[type=file][data-action="pick-photos"]').setInputFiles([
    { name: 'rum1.jpg', mimeType: 'image/jpeg', buffer: jpeg },
    { name: 'rum2.jpg', mimeType: 'image/jpeg', buffer: jpeg },
  ]);
  await page.locator('.photo img').nth(1).waitFor();
  await page.getByRole('button', { name: 'Bredspackling och målning' }).click();
  await page.locator('#desc').fill('Kunden vill ha sovrummet bredspacklat och målat, ljusgrå väggar och vitt tak.');
  await page.getByText(/Mått \(ger exaktare/).click();
  await page.locator('#m-length').fill('4');
  await page.locator('#m-width').fill('3');
  await page.locator('#m-height').fill('2,5');
  await page.locator('#m-doors').fill('1');
  await page.locator('#m-windows').fill('1');
  await page.getByText('31,6 m²').waitFor();
  await page.locator('#cust').fill('Anna Svensson');
  await page.locator('#waddr').fill('Kåbovägen 12, Uppsala');
  await shot(page, '03-nytt-jobb');
  await createBtn.click();

  // ---- 4. Questions and refinement ----
  await page.getByRole('heading', { name: 'Frågor för en säkrare kalkyl' }).waitFor();
  await page.getByRole('button', { name: 'Ungefär samma' }).click();
  await page.getByRole('button', { name: 'Nej', exact: true }).click();
  await shot(page, '04-oversikt');
  await page.getByRole('button', { name: /Uppdatera kalkylen/ }).first().click();
  await page.getByText('Kalkylen är uppdaterad.').waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Frågor för en säkrare kalkyl' }).count(), 0);

  // ---- 5. Kalkyl ----
  await page.getByRole('tab', { name: 'Kalkyl' }).click();
  const labor = page.locator('[data-bind="calc.lines.0.unitPriceExVat"]');
  assert.equal(await labor.inputValue(), '620', 'labour uses own hourly rate');
  await page.locator('.cline').first().getByText('Din prislista').waitFor();
  await page.getByText('Framkörningsavgift').first().waitFor({ state: 'attached' });
  assert.match(await page.locator('#live-summary').innerText(), new RegExp(kr(expected.calc.toPay, 0).replace(/\s/g, '\\s')));
  // Own net price for the wall paint, saved to the price list.
  const paintCost = page.locator('.cline', { has: page.locator('input[value^="Väggfärg"]') }).locator('[data-bind$="unitCostExVat"]');
  await paintCost.fill('1000');
  await page.locator('.cline', { has: page.locator('input[value^="Väggfärg"]') }).getByRole('button', { name: /Spara inköpspriset/ }).click();
  await page.getByText(/sparat i prislistan/).waitFor();
  await page.getByText('Beställning till grossist').waitFor();
  await shot(page, '05-kalkyl');
  // Restore the estimated cost so the expected total still holds.
  await page.locator('.cline', { has: page.locator('input[value^="Väggfärg"]') }).locator('[data-bind$="unitCostExVat"]').fill('1150');
  await docShot(page, '1-kalkyl', page.getByRole('heading', { name: 'Summering' }));

  // ---- 6. Offert, send for approval ----
  await page.getByRole('tab', { name: 'Offert' }).click();
  await page.getByLabel('Mobil').fill('070-765 43 21');
  await page.getByLabel('E-post', { exact: true }).fill('anna@exempel.se');
  await page.getByLabel('Faktureringsadress').fill('Kåbovägen 12\n752 36 Uppsala');
  await page.locator('#scope').waitFor();
  assert.match(await page.locator('#scope').inputValue(), /Bredspackling av väggar 2 ggr/);
  const toPay = kr(expected.calc.toPay, 0);
  assert.match(await page.locator('#live-summary').innerText(), new RegExp(toPay.replace(/\s/g, '\\s')));
  await page.getByRole('button', { name: /Förhandsgranska/ }).click();
  const overlay = page.locator('#overlay');
  await overlay.getByText('OFFERT', { exact: true }).waitFor();
  await overlay.getByText('Arbetsbeskrivning', { exact: true }).waitFor();
  await overlay.getByText(/Godkänd för F-skatt/).waitFor();
  await shot(page, '06-offert-forhandsvisning');
  await page.getByRole('button', { name: 'Stäng' }).click();
  await page.getByRole('button', { name: '📨 Skicka för godkännande' }).click();
  await page.getByText('Skicka länken till kunden.').waitFor();
  const offerUrl = await page.locator('#link-offer').inputValue();
  assert.match(offerUrl, /\/s\/[A-Za-z0-9_-]{20,}$/);
  await page.getByText('Skickad – väntar på kund').waitFor();
  await shot(page, '07-offert-skickad');
  await docShot(page, '2-offert-skickad');

  // ---- 7. The customer approves on their phone ----
  const cust = await customerPage(offerUrl);
  await cust.getByRole('heading', { name: 'Offert från Målarfirman Andersson AB' }).waitFor();
  assert.match(await cust.locator('main').innerText(), new RegExp(toPay.replace(/\s/g, '\\s')));
  assert.equal(await cust.getByText('Intern marginal').count(), 0);
  await cust.getByRole('heading', { name: 'Uppgifter för ROT-avdrag' }).waitFor();
  await shot(cust, '08-kund-offert');
  assert.equal(await cust.locator('[data-method="bankid"]').getAttribute('aria-pressed'), 'true', 'BankID is the default method');
  await cust.getByRole('button', { name: 'Rita signatur' }).click();
  await cust.getByRole('button', { name: /Godkänn offert/ }).click();
  await cust.getByText(/Fyll i .*personnummer/).waitFor();
  await cust.getByLabel('Köpare 1, namn').fill('Anna Svensson');
  await cust.getByLabel('Personnummer').fill('19811218-9877');
  await cust.getByText('Kontrollera personnumret').waitFor();
  await cust.getByLabel('Personnummer').fill('19811218-9876');
  await cust.getByText('✔ Giltigt personnummer').waitFor();
  await cust.getByLabel('Fastighetsbeteckning').fill('Uppsala Kåbo 1:23');
  await cust.getByLabel('Ditt namn').fill('Anna Svensson');
  await drawSignature(cust);
  await cust.getByLabel(/Jag har läst offerten/).check();
  await shot(cust, '09-kund-signerar');
  await docShot(cust, '3-kund-rot-uppgifter', cust.getByRole('heading', { name: 'Uppgifter för ROT-avdrag' }));
  await cust.getByRole('button', { name: /Godkänn offert/ }).click();
  await cust.getByRole('heading', { name: /Tack! Offerten är godkänd/ }).waitFor();
  await cust.getByText('Godkänd digitalt').waitFor();
  await shot(cust, '10-kund-kvitto');
  await docShot(cust, '4-kund-kvitto');
  await cust.reload();
  await cust.getByText('✔ Godkänd').first().waitFor();
  assert.equal(await cust.getByRole('button', { name: /Godkänn offert/ }).count(), 0, 'cannot sign twice');
  await cust.context().close();

  // ---- 8. Status reaches the tradesperson; ROT details are imported ----
  await page.getByRole('button', { name: /Uppdatera status/ }).click();
  await page.getByText(/är godkänd av kunden/).waitFor();
  await page.getByText(/av Anna Svensson \(ritad signatur\)/).waitFor();
  await page.getByText('Kundens ROT/RUT-uppgifter').click();
  assert.equal(await page.locator('[data-bind="customer.buyers.0.personalNumber"]').inputValue(), '19811218-9876');
  assert.equal(await page.locator('[data-bind="customer.propertyId"]').inputValue(), 'Uppsala Kåbo 1:23');
  await shot(page, '11-offert-godkand');
  await page.getByRole('tab', { name: 'Kalkyl' }).click();
  await page.getByText('Offerten är godkänd och kalkylen är låst.').waitFor();
  assert.equal(await page.locator('[data-bind="calc.lines.0.quantity"]').isDisabled(), true);

  // ---- 9. ÄTA ----
  await page.getByRole('tab', { name: 'ÄTA' }).click();
  await page.getByRole('button', { name: /Lägg till ÄTA/ }).click();
  await page.locator('input[data-action="add-ata-photo"]').setInputFiles({ name: 'list.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await page.locator('.photo img').first().waitFor();
  await page.locator('#ata-input').fill('Golvlisten i hallen är rötskadad, kunden vill byta hela listen, ca 8 meter.');
  await page.getByRole('button', { name: /Föreslå ÄTA med AI/ }).click();
  await page.getByText('Förslaget är klart.').waitFor();
  assert.equal(await page.getByLabel('Rubrik').inputValue(), 'Byte av golvlist i hall');
  await shot(page, '12-ata');
  await docShot(page, '5-ata', page.getByRole('heading', { name: '2. Beskrivning till kunden' }));
  await page.getByRole('button', { name: /Skicka till kunden för godkännande/ }).click();
  const ataUrl = await page.locator('.link-box input').inputValue();
  const cust2 = await customerPage(ataUrl);
  await cust2.getByRole('heading', { name: /ÄTA från Målarfirman/ }).waitFor();
  assert.equal(await cust2.getByRole('heading', { name: /Uppgifter för ROT/ }).count(), 0, 'no ROT form for ÄTA');
  // Signed with BankID (demo client: pending twice, then complete)
  await cust2.getByLabel(/Jag har läst ÄTA-arbetet/).check();
  await cust2.getByRole('button', { name: /Signera ÄTA med BankID/ }).click();
  // On a phone: a link that starts the BankID app on this device, or QR for another device
  const open = cust2.getByRole('link', { name: 'Öppna BankID-appen' });
  assert.match(await open.getAttribute('href'), /^https:\/\/app\.bankid\.com\/\?autostarttoken=[\w-]+&redirect=null$/);
  await cust2.getByRole('button', { name: /BankID på en annan enhet/ }).click();
  await cust2.locator('.bankid-qr svg').waitFor();
  assert.match(await cust2.locator('.bankid-msg').innerText(), /BankID/);
  await shot(cust2, '13-kund-bankid');
  await docShot(cust2, '7-kund-bankid', cust2.locator('.bankid-qr'));
  await cust2.getByRole('heading', { name: /Tack! ÄTA-arbetet är godkänt/ }).waitFor({ timeout: 20_000 });
  await cust2.getByText('Signerat med BankID av Anna Svensson').waitFor();
  await cust2.context().close();
  await page.getByRole('button', { name: /Uppdatera status/ }).click();
  await page.getByText(/ÄTA .* är godkänd av kunden/).waitFor();
  await page.getByText(/av Anna Svensson \(BankID\)/).waitFor();

  // ---- 10. Fakturaunderlag ----
  await page.getByRole('tab', { name: 'Faktura' }).click();
  await page.getByRole('button', { name: /Skapa fakturaunderlag/ }).click();
  await page.getByRole('heading', { name: 'Faktura 1001' }).waitFor();
  await page.getByText(/✔ ÄTA 1001-1 Byte av golvlist i hall/).waitFor();
  const offeredHours = expected.calc.hours;
  await page.locator('[data-bind^="invoice.laborOverrides."]').first().fill(String(offeredHours + 2).replace('.', ','));
  const summary = await page.locator('#live-summary').innerText();
  assert.doesNotMatch(summary, new RegExp(kr(expected.calc.toPay, 0).replace(/\s/g, '\\s')), 'invoice differs from offer');
  assert.equal(await page.getByText('Saknas för en korrekt faktura').count(), 0, (await page.locator('.notice').allInnerTexts()).join('\n'));
  await shot(page, '13-faktura');
  await page.getByRole('button', { name: /Förhandsgranska/ }).click();
  await overlay.getByText('FAKTURA', { exact: true }).waitFor();
  const docText = await overlay.innerText();
  assert.match(docText, /ÄTA 1001-1/);
  assert.match(docText, /19811218-9876/);
  assert.match(docText, /Uppsala Kåbo 1:23/);
  assert.match(docText, /Bankgiro 123-4567/);
  await shot(page, '14-faktura-forhandsvisning');
  await docShot(page, '6-faktura');
  const pdf = await page.pdf({ format: 'A4', printBackground: true });
  assert.ok(pdf.length > 10_000, 'PDF rendered');
  if (SHOTS) fs.writeFileSync(path.join(SHOTS, 'faktura.pdf'), pdf);
  await page.getByRole('button', { name: 'Stäng' }).click();

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Exportera CSV/ }).click()]);
  const csv = fs.readFileSync(await download.path(), 'utf8');
  assert.match(csv, /^\uFEFFFakturanr;"Kund";"Avsnitt"/);
  assert.match(csv, /ÄTA 1001-1/);
  assert.match(csv, /ROT-avdrag/);

  await page.getByRole('button', { name: 'Markera som fakturerad' }).click();
  await page.getByRole('link', { name: /Jobb/ }).first().click();
  await page.locator('.project-card').getByText('Fakturerad').waitFor();
  await shot(page, '15-jobblista');

  assert.deepEqual(errors, []);
});

test('desktop layout renders without errors', async () => {
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  watch(p, 'desktop');
  await p.goto(`${base}/#/settings`);
  await p.getByRole('heading', { name: 'Prislista och timdebitering' }).waitFor();
  await shot(p, '16-desktop-installningar');
  await p.goto(`${base}/s/finns-inte-alls-xxxxxxxxxxxxxxxx`);
  await p.getByRole('heading', { name: 'Dokumentet hittades inte' }).waitFor();
  await p.close();
  // The unknown link answers 404 on purpose.
  assert.deepEqual(errors.filter((e) => !/status of 404/.test(e)), []);
});
