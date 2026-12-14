// HTTP-level tests of the Express app in demo mode.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../server/app.js';
import { createMockAI } from '../../server/ai/mock.js';
import { createShareStore } from '../../server/lib/shares.js';

const IMG = { data: 'A'.repeat(200), mediaType: 'image/jpeg' };
const SIG = `data:image/png;base64,${Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(300, 7)]).toString('base64')}`;
let server; let base; const sent = [];
const shares = createShareStore();

before(async () => {
  const app = createApp({
    ai: createMockAI({ delayMs: 0 }), shares,
    mailer: { async send(m) { sent.push(m); } },
    accessCode: 'hemlig', rateLimit: { max: 1000, windowMs: 60_000 },
  });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const req = (method, path, body, headers = {}) => fetch(base + path, {
  method, headers: { 'content-type': 'application/json', 'x-access-code': 'hemlig', ...headers }, body: body ? JSON.stringify(body) : undefined,
});
const post = (path, body, headers) => req('POST', path, body, headers);

test('config reports demo mode and access code requirement', async () => {
  const r = await (await fetch(`${base}/api/config`)).json();
  assert.equal(r.demo, true);
  assert.equal(r.accessCodeRequired, true);
});

test('analyze requires access code and validates input', async () => {
  assert.equal((await post('/api/analyze', { images: [IMG] }, { 'x-access-code': 'fel' })).status, 401);
  const r = await post('/api/analyze', { images: [] });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /minst en bild/);
});

test('analyze returns a business plan with rounded-up quantities', async () => {
  const r = await post('/api/analyze', { images: [IMG], description: 'Måla sovrummet', measurements: { length: 4, width: 3, height: 2.5, doors: 1, windows: 1 }, priceList: { yrken: ['Målare'] } });
  assert.equal(r.status, 200);
  const { plan } = await r.json();
  assert.ok(plan.scope_of_work.length > 3);
  assert.ok(plan.labor[0].hours > 0);
  assert.equal(plan.steps, undefined);
  assert.equal(plan.tools, undefined);
  const paint = plan.materials.find((m) => m.id === 'm1'); // 31.6 m² × 2 / 8 = 7.9 l +10 % → 1 × 10 l
  assert.equal(paint.packages, 1);
});

test('ata endpoint', async () => {
  assert.equal((await post('/api/ata', { description: '' })).status, 400);
  const r = await post('/api/ata', { description: 'Kunden vill byta golvlisten i hallen', jobTitle: 'Målning' });
  assert.equal(r.status, 200);
  const { ata } = await r.json();
  assert.ok(ata.labor.length > 0 && ata.customer_description.length > 10);
});

test('old price search endpoint is gone', async () => {
  assert.equal((await post('/api/prices', { location: 'x', items: [] })).status, 404);
});

const offerDoc = (deductionType = 'ROT') => ({
  number: '1001', jobTitle: 'Målning sovrum', company: { name: 'Måleri AB', email: 'firma@example.com' },
  calc: { deductionType, toPay: 10000, margin: { grossProfit: 5000 } },
});

async function share(kind = 'offert', doc = offerDoc(), extra = {}) {
  const r = await post('/api/shares', { kind, document: doc, ...extra });
  assert.equal(r.status, 201);
  return r.json();
}

test('share: create strips margin, public view, viewed status for owner', async () => {
  const s = await share();
  assert.match(s.url, /\/s\/[\w-]{20,}$/);
  assert.equal((await post('/api/shares', { kind: 'offert', document: offerDoc() }, { 'x-access-code': 'fel' })).status, 401);
  const pub = await (await fetch(`${base}/api/public/shares/${s.token}`)).json();
  assert.equal(pub.document.calc.margin, undefined, 'margin never reaches the customer');
  assert.equal(pub.document.calc.toPay, 10000);
  const own = await (await req('GET', `/api/shares/${s.id}`, null, { 'x-owner-key': s.ownerKey })).json();
  assert.equal(own.status, 'viewed');
  assert.equal((await req('GET', `/api/shares/${s.id}`, null, { 'x-owner-key': 'wrong' })).status, 404);
  const page = await fetch(`${base}/s/${s.token}`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<html/);
});

test('sign offer with ROT: validates personnummer + fastighet, records audit trail once', async () => {
  const s = await share();
  const signUrl = `/api/public/shares/${s.token}/sign`;
  const base1 = { signerName: 'Anna Andersson', signatureImage: SIG, accept: true };
  let r = await post(signUrl, { ...base1, customer: { buyers: [{ name: 'Anna', personalNumber: '811218-9877' }], propertyId: 'Uppsala Kåbo 1:23' } });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /personnummer/);
  r = await post(signUrl, { ...base1, accept: false, customer: {} });
  assert.equal(r.status, 400);
  r = await post(signUrl, { ...base1, signatureImage: 'data:image/png;base64,AAAA' });
  assert.equal(r.status, 400);
  r = await post(signUrl, { ...base1, customer: { buyers: [{ name: 'Anna', personalNumber: '811218-9876' }], propertyType: 'house', propertyId: 'Uppsala Kåbo 1:23' } });
  assert.equal(r.status, 200);
  const signed = await r.json();
  assert.equal(signed.status, 'signed');
  assert.match(signed.docHash, /^[0-9a-f]{64}$/);

  const own = await (await req('GET', `/api/shares/${s.id}`, null, { 'x-owner-key': s.ownerKey })).json();
  assert.equal(own.status, 'signed');
  assert.equal(own.response.signerName, 'Anna Andersson');
  assert.equal(own.response.customer.buyers[0].personalNumber, '19811218-9876');
  assert.ok(own.response.ip && own.response.decidedAt);
  assert.equal(own.response.docHash, signed.docHash);

  const again = await post(signUrl, { ...base1, customer: { buyers: [{ name: 'Anna', personalNumber: '811218-9876' }], propertyId: 'Uppsala Kåbo 1:23' } });
  assert.equal(again.status, 409);
  await new Promise((res) => setTimeout(res, 20));
  assert.ok(sent.some((m) => m.to === 'firma@example.com' && /godkänt/.test(m.subject)), 'owner notified');
  const pub = await (await fetch(`${base}/api/public/shares/${s.token}`)).json();
  assert.equal(pub.signerName, 'Anna Andersson');
  assert.equal(pub.response, undefined, 'no personal data in public view');
});

test('BRF: needs org.nr + lägenhetsnummer', async () => {
  const s = await share();
  const r = await post(`/api/public/shares/${s.token}/sign`, { signerName: 'Bo B', signatureImage: SIG, accept: true,
    customer: { buyers: [{ name: 'Bo', personalNumber: '811218-9876' }], propertyType: 'brf', brfOrgNumber: '556036-0793', apartmentNumber: '1102' } });
  assert.equal(r.status, 200);
});

test('ÄTA without deduction signs without ROT data; decline and withdraw', async () => {
  const ata = await share('ata', { ...offerDoc('none'), number: 'ÄTA 1' });
  assert.equal((await post(`/api/public/shares/${ata.token}/sign`, { signerName: 'Anna A', signatureImage: SIG, accept: true })).status, 200);

  const d = await share();
  const r = await post(`/api/public/shares/${d.token}/decline`, { reason: 'För dyrt' });
  assert.equal(r.status, 200);
  assert.equal((await (await req('GET', `/api/shares/${d.id}`, null, { 'x-owner-key': d.ownerKey })).json()).response.reason, 'För dyrt');

  const w = await share();
  assert.equal((await post(`/api/shares/${w.id}/withdraw`, {}, { 'x-owner-key': w.ownerKey })).status, 200);
  const sr = await post(`/api/public/shares/${w.token}/sign`, { signerName: 'Anna A', signatureImage: SIG, accept: true, customer: {} });
  assert.equal(sr.status, 409);
  assert.match((await sr.json()).error, /dragit tillbaka/);
});

test('expired offer cannot be signed', async () => {
  const s = await share('ata', offerDoc('none'), { expiresAt: new Date(Date.now() - 1000).toISOString() });
  const pub = await (await fetch(`${base}/api/public/shares/${s.token}`)).json();
  assert.equal(pub.status, 'expired');
  const r = await post(`/api/public/shares/${s.token}/sign`, { signerName: 'Anna A', signatureImage: SIG, accept: true });
  assert.equal(r.status, 409);
});

test('unknown token 404', async () => {
  assert.equal((await fetch(`${base}/api/public/shares/nope`)).status, 404);
});

test('retention purge removes old shares', () => {
  const store = createShareStore({ retentionDays: -1 });
  store.create({ kind: 'ata', document: {} });
  assert.equal(store.purgeOld(), 1);
});

test('email validates and sends', async () => {
  assert.equal((await post('/api/email', { to: 'nej', subject: 'x', html: '<p>x</p>' })).status, 400);
  assert.equal((await post('/api/email', { to: 'kund@example.com', subject: 'Faktura', html: '<p>Hej</p>' })).status, 200);
});

test('rate limiter blocks after max', async () => {
  const app = createApp({ ai: createMockAI({ delayMs: 0 }), rateLimit: { max: 1, windowMs: 60_000 } });
  const s = await new Promise((r) => { const x = app.listen(0, () => r(x)); });
  const u = `http://127.0.0.1:${s.address().port}/api/ata`;
  const opts = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ description: 'byt list' }) };
  assert.equal((await fetch(u, opts)).status, 200);
  assert.equal((await fetch(u, opts)).status, 429);
  s.close();
});
