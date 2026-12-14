// End-to-end test: starts the server in demo mode and drives the UI in Chromium
// through the full flow (photo → plan → questions → shopping list → prices →
// steps → quote/invoice). Run: npm run test:e2e   (SCREENSHOTS=dir to save images)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../../server/app.js';
import { createMockAI } from '../../server/ai/mock.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const SHOTS = process.env.SCREENSHOTS;
let server; let base; let browser; let page; const errors = [];

async function shot(name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
}

before(async () => {
  const app = createApp({ ai: createMockAI({ delayMs: 200 }), rateLimit: { max: 1000, windowMs: 60_000 } });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1, locale: 'sv-SE' });
  page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('dialog', (d) => d.accept());
});

after(async () => {
  await browser?.close();
  server?.close();
});

// A small real JPEG made by the browser itself.
async function makeJpeg() {
  const p = await browser.newPage({ viewport: { width: 400, height: 300 } });
  await p.setContent('<div style="width:400px;height:300px;background:linear-gradient(#d9d4cb,#b8ad9c)"><div style="margin:60px;width:120px;height:200px;background:#fff"></div></div>');
  const buf = await p.screenshot({ type: 'jpeg' });
  await p.close();
  return buf;
}

test('full private + business flow', async () => {
  await page.goto(base);
  await page.getByText('Demoläge').waitFor();
  await page.getByRole('heading', { name: 'Fota. Beskriv. Fixa.' }).waitFor();
  await shot('01-start');

  await page.getByRole('link', { name: /Starta nytt jobb/ }).click();
  const analyzeBtn = page.getByRole('button', { name: /Analysera/ });
  assert.equal(await analyzeBtn.isDisabled(), true, 'analyze disabled without photos');

  const jpeg = await makeJpeg();
  await page.locator('input[type=file][data-action="pick-photos"]').setInputFiles([
    { name: 'rum1.jpg', mimeType: 'image/jpeg', buffer: jpeg },
    { name: 'rum2.jpg', mimeType: 'image/jpeg', buffer: jpeg },
  ]);
  await page.locator('.photo img').nth(1).waitFor();
  assert.equal(await page.locator('.photo').count(), 2);

  await page.getByRole('button', { name: 'Måla om väggarna' }).click();
  await page.locator('#desc').fill('Jag vill måla om sovrummet i ljusgrått och laga hålen.');
  await page.getByText(/Mått \(valfritt/).click();
  await page.locator('#m-length').fill('4');
  await page.locator('#m-width').fill('3');
  await page.locator('#m-height').fill('2.5');
  await page.locator('#m-doors').fill('1');
  await page.locator('#m-windows').fill('1');
  await assert.doesNotReject(page.getByText('31,6 m²').waitFor({ timeout: 2000 }));
  await page.locator('#loc').fill('Uppsala');
  await shot('02-nytt-jobb');

  await analyzeBtn.click();
  await page.getByRole('heading', { name: 'Måla om väggar och tak i sovrum' }).waitFor();
  await page.getByText('AI:n behöver veta lite mer').waitFor();
  await shot('03-oversikt-fragor');

  // Answer a question and refine
  await page.getByRole('button', { name: 'Ljusare kulör' }).click();
  assert.equal(await page.getByRole('button', { name: 'Ljusare kulör' }).getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: /Uppdatera förslaget/ }).first().click();
  await page.getByText('Förslaget är uppdaterat.').waitFor();
  assert.equal(await page.getByText('AI:n behöver veta lite mer').count(), 0);

  // Shopping list: 31.6 m² × 2 / 8 = 7.9 l → +10 % = 8.69 l → 3 × 3 l
  await page.getByRole('tab', { name: 'Inköpslista' }).click();
  const paintRow = page.locator('li', { hasText: 'Väggfärg helmatt/glans 7' });
  await assert.doesNotReject(paintRow.getByText('3 st × 3 l burk').waitFor());
  await paintRow.locator('input[data-action="edit-net"]').fill('12');
  await paintRow.locator('input[data-action="edit-net"]').dispatchEvent('change');
  // 12 l +10 % = 13.2 l → 5 × 3 l
  await page.locator('li', { hasText: 'Väggfärg helmatt/glans 7' }).getByText('5 st × 3 l burk').waitFor();
  await page.locator('li', { hasText: 'Takfärg' }).locator('input[type=checkbox]').check();
  await page.locator('li.done', { hasText: 'Takfärg' }).waitFor();
  await shot('04-inkopslista');

  // Prices
  await page.getByRole('tab', { name: 'Priser' }).click();
  assert.equal(await page.locator('#ploc').inputValue(), 'Uppsala');
  await page.getByRole('button', { name: /Sök priser/ }).click();
  await page.getByRole('heading', { name: /Billigast totalt/ }).waitFor();
  assert.ok(await page.getByText('Bauhaus Uppsala').first().isVisible());
  await shot('05-priser');

  // Steps
  await page.getByRole('tab', { name: 'Arbetssteg' }).click();
  await page.getByText('Steg 1: Förbered rummet').waitFor();
  await page.locator('.step').first().getByLabel('Klart').check();
  await page.getByText(/1\/7 klara/).waitFor();
  await shot('06-arbetssteg');

  // Business mode: settings + quote
  await page.locator('#mode-business').click();
  await page.getByRole('tab', { name: 'Offert/Faktura' }).waitFor();
  await page.getByRole('link', { name: /Inställningar/ }).click();
  await page.locator('#s-company-name').fill('Svenssons Måleri AB');
  await page.locator('#s-company-orgNumber').fill('556677-8899');
  await page.locator('#s-company-vatNumber').fill('SE556677889901');
  await page.locator('#s-company-address').fill('Verkstadsgatan 1\n753 23 Uppsala');
  await page.locator('#s-company-bankgiro').fill('123-4567');
  await page.goBack();
  await page.goBack();
  await page.getByRole('tab', { name: 'Offert/Faktura' }).click();
  await page.locator('#q-quote-customer-name').fill('Anna Andersson');
  await page.locator('#q-quote-customer-email').fill('anna@example.com');
  await page.locator('#q-addr').fill('Sovrumsvägen 2\n752 20 Uppsala');
  await page.locator('#q-quote-hours').fill('14');
  await page.locator('#q-quote-hourlyRate').fill('500');
  // Labour 7000 ex VAT → 8750 inc → ROT 30 % = 2625
  await page.locator('#quote-summary').getByText('−2 625,00 kr').waitFor();
  await shot('07-offert-formular');

  await page.getByRole('button', { name: /Förhandsgranska/ }).click();
  const paper = page.locator('#doc-paper');
  await paper.getByText('OFFERT', { exact: true }).waitFor();
  assert.ok(await paper.getByText('Svenssons Måleri AB').first().isVisible());
  assert.ok(await paper.getByText('ROT-avdrag (preliminärt)').isVisible());
  assert.ok(await paper.getByText('Arbetsbeskrivning').isVisible());
  await shot('08-offert-dokument');
  await page.getByRole('button', { name: 'Stäng' }).click();

  // Invoice with total-only display and fixed price
  await page.getByRole('button', { name: 'Faktura', exact: true }).click();
  await page.getByRole('button', { name: 'Fast totalsumma' }).click();
  await page.locator('#q-quote-fixedPriceExVat').fill('20000');
  await page.locator('#q-quote-fixedLaborSharePercent').fill('60');
  await page.getByRole('button', { name: 'Visa bara totalsumma' }).click();
  // 12000 labour → 15000 inc → ROT 4500; total 25000 → to pay 20 500
  await page.locator('#quote-summary').getByText('20 500 kr', { exact: true }).waitFor();
  await page.locator('#quote-summary').getByText(/personnummer/).waitFor();
  await page.locator('#q-quote-customer-personalNumber').fill('19800101-1234');
  await page.locator('#q-quote-customer-propertyId').fill('Uppsala Kåbo 1:23');
  await page.getByRole('button', { name: /Förhandsgranska/ }).click();
  await paper.getByText('FAKTURA', { exact: true }).waitFor();
  assert.ok(await paper.getByText('Förfallodatum').isVisible());
  assert.ok(await paper.getByText(/Godkänd för F-skatt/).isVisible());
  await shot('09-faktura-dokument');
  if (SHOTS) {
    await page.locator('#doc-paper').screenshot({ path: path.join(SHOTS, '09b-faktura-mobil.png') });
    await page.emulateMedia({ media: 'print' });
    await page.pdf({ path: path.join(SHOTS, 'faktura.pdf'), format: 'A4', printBackground: true });
    await page.emulateMedia({ media: 'screen' });
  }
  await page.getByRole('button', { name: 'Stäng' }).click();

  // Company customer with reverse charge: no VAT, no ROT
  await page.locator('#view .seg').getByRole('button', { name: 'Företag', exact: true }).click();
  await page.locator('#q-quote-customer-vatNumber').fill('SE559988776601');
  await page.getByLabel(/Omvänd byggmoms/).check();
  await page.locator('#quote-summary').getByText('Moms (omvänd)').waitFor();
  await page.locator('#quote-summary').getByText('20 000,00 kr').first().waitFor();

  // Persistence: reload, project still there with quote
  await page.goto(`${base}/#/`);
  await page.getByText('Måla om väggar och tak i sovrum').waitFor();
  await shot('10-projektlista');

  assert.deepEqual(errors, [], `browser errors:\n${errors.join('\n')}`);
});

test('server error is shown to the user', async () => {
  const failing = createApp({ ai: { demo: false, model: 'x', analyze: async () => { const e = new Error('Serverns API-nyckel är ogiltig.'); e.status = 500; throw Object.assign(e, { constructor: Error }); }, findPrices: async () => ({}) } });
  const s = await new Promise((r) => { const x = failing.listen(0, () => r(x)); });
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await p.goto(`http://127.0.0.1:${s.address().port}/#/new`);
  await p.locator('input[type=file][data-action="pick-photos"]').setInputFiles([{ name: 'a.jpg', mimeType: 'image/jpeg', buffer: await makeJpeg() }]);
  await p.locator('.photo img').waitFor();
  await p.getByRole('button', { name: /Analysera/ }).click();
  await p.locator('#toast.error').waitFor();
  assert.match(await p.locator('#toast').textContent(), /oväntat fel/);
  // Draft photos are kept so the user can retry
  assert.equal(await p.locator('.photo').count(), 1);
  await p.close();
  s.close();
});
