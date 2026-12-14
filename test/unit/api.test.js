// HTTP-level tests of the Express app in demo mode.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../server/app.js';
import { createMockAI } from '../../server/ai/mock.js';

const IMG = { data: 'A'.repeat(200), mediaType: 'image/jpeg' };
let server; let base; let sent = [];

before(async () => {
  const app = createApp({
    ai: createMockAI({ delayMs: 0 }),
    mailer: { async send(m) { sent.push(m); } },
    accessCode: 'hemlig',
    rateLimit: { max: 1000, windowMs: 60_000 },
  });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const post = (path, body, code = 'hemlig') => fetch(base + path, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-access-code': code }, body: JSON.stringify(body),
});

test('config reports demo mode and access code requirement', async () => {
  const r = await (await fetch(`${base}/api/config`)).json();
  assert.equal(r.demo, true);
  assert.equal(r.accessCodeRequired, true);
  assert.equal(r.emailEnabled, true);
});

test('analyze requires access code', async () => {
  const r = await post('/api/analyze', { images: [IMG] }, 'fel');
  assert.equal(r.status, 401);
});

test('analyze validates input', async () => {
  const r = await post('/api/analyze', { images: [] });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /minst en bild/);
});

test('analyze returns plan with rounded-up purchase quantities', async () => {
  const r = await post('/api/analyze', { images: [IMG], description: 'Måla sovrummet', includeTools: false,
    measurements: { length: 4, width: 3, height: 2.5, doors: 1, windows: 1 } });
  assert.equal(r.status, 200);
  const { plan } = await r.json();
  assert.equal(plan.tools.length, 0);
  const paint = plan.materials.find((m) => m.id === 'm1');
  // 31.6 m² × 2 / 8 = 7.9 l, +10 % = 8.69 l -> 3 × 3 l
  assert.equal(paint.packages, 3);
  assert.equal(paint.purchase_quantity, 9);
  assert.ok(plan.steps.length >= 5);
});

test('prices returns offers per item', async () => {
  const r = await post('/api/prices', { location: 'Uppsala', items: [{ id: 'm1', name: 'Väggfärg', package_label: '3 l burk' }] });
  assert.equal(r.status, 200);
  const { report } = await r.json();
  assert.equal(report.items[0].item_id, 'm1');
  assert.ok(report.items[0].offers.length > 0);
});

test('prices requires a location', async () => {
  const r = await post('/api/prices', { location: '', items: [{ id: 'm1', name: 'x' }] });
  assert.equal(r.status, 400);
});

test('email validates and sends', async () => {
  const bad = await post('/api/email', { to: 'inte-en-adress', subject: 'x', html: '<p>x</p>' });
  assert.equal(bad.status, 400);
  const ok = await post('/api/email', { to: 'kund@example.com', subject: 'Offert', html: '<p>Hej</p>' });
  assert.equal(ok.status, 200);
  assert.equal(sent[0].to, 'kund@example.com');
});

test('unknown api route gives json 404', async () => {
  const r = await fetch(`${base}/api/nope`);
  assert.equal(r.status, 404);
});

test('rate limiter blocks after max', async () => {
  const app = createApp({ ai: createMockAI({ delayMs: 0 }), rateLimit: { max: 1, windowMs: 60_000 } });
  const s = await new Promise((r) => { const x = app.listen(0, () => r(x)); });
  const u = `http://127.0.0.1:${s.address().port}/api/prices`;
  const body = JSON.stringify({ location: 'Lund', items: [{ id: 'a', name: 'b' }] });
  const opts = { method: 'POST', headers: { 'content-type': 'application/json' }, body };
  assert.equal((await fetch(u, opts)).status, 200);
  assert.equal((await fetch(u, opts)).status, 429);
  s.close();
});
