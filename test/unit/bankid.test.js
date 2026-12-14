// BankID: QR codes, the real RP client over mutual TLS (against a local fake
// BankID server with throwaway certificates) and the signing API end to end.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createApp } from '../../server/app.js';
import { createMockAI } from '../../server/ai/mock.js';
import { createShareStore } from '../../server/lib/shares.js';
import { qrData, createBankIdClient, createDemoBankId, createBankIdFromEnv } from '../../server/lib/bankid.js';

const ROT_CUSTOMER = { buyers: [{ name: 'Anna', personalNumber: '811218-9876' }], propertyType: 'house', propertyId: 'Uppsala Kåbo 1:23' };
const offerDoc = (deductionType = 'ROT') => ({
  number: '1001', jobTitle: 'Målning sovrum', company: { name: 'Måleri AB', email: 'firma@example.com' },
  calc: { deductionType, deduction: deductionType === 'none' ? 0 : 4338, toPay: 14467, margin: { grossProfit: 5000 } },
});

function startServer(opts) {
  const app = createApp({ ai: createMockAI({ delayMs: 0 }), shares: createShareStore(), rateLimit: { max: 1000, windowMs: 60_000 }, ...opts });
  return new Promise((resolve) => {
    const server = app.listen(0, () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

let srv; let bankidLog = [];
before(async () => {
  const demo = createDemoBankId({ pendingCollects: 1 });
  // Record what the app sends to BankID.
  const spy = { ...demo, sign: async (p) => { bankidLog.push(p); return demo.sign(p); } };
  srv = await startServer({ bankid: spy });
});
after(() => srv.server.close());

const post = (base, p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
async function share(base, kind = 'offert', doc = offerDoc()) {
  const r = await post(base, '/api/shares', { kind, document: doc });
  assert.equal(r.status, 201);
  return r.json();
}
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

test('animated QR data follows the BankID format', () => {
  const secret = 'd28db9a7-4cde-429e-a983-359be676944c';
  const expected = crypto.createHmac('sha256', secret).update('3').digest('hex');
  assert.equal(qrData('67df3917-fa0d-44e5-b327-edcc928297f8', secret, 3), `bankid.67df3917-fa0d-44e5-b327-edcc928297f8.3.${expected}`);
});

test('demo BankID: pending, then complete with a test user', async () => {
  const b = createDemoBankId({ pendingCollects: 2 });
  const { orderRef, autoStartToken, qrStartToken, qrStartSecret } = await b.sign({ endUserIp: '1.2.3.4', userVisibleData: 'x' });
  assert.ok(orderRef && autoStartToken && qrStartToken && qrStartSecret);
  assert.equal((await b.collect(orderRef)).hintCode, 'outstandingTransaction');
  assert.equal((await b.collect(orderRef)).hintCode, 'userSign');
  const done = await b.collect(orderRef);
  assert.equal(done.status, 'complete');
  assert.equal(done.completionData.user.name, 'Test Testsson');
  const o2 = await b.sign({ endUserIp: '1.2.3.4', userVisibleData: 'x' });
  await b.cancel(o2.orderRef);
  assert.equal((await b.collect(o2.orderRef)).hintCode, 'userCancel');
});

test('BankID is off unless configured; demo with BANKID_DEMO=1; CA file required', () => {
  assert.equal(createBankIdFromEnv({}), null);
  assert.equal(createBankIdFromEnv({ BANKID_DEMO: '1' }).demo, true);
  assert.throws(() => createBankIdFromEnv({ BANKID_PFX_FILE: '/x.p12' }), /BANKID_CA_FILE/);
});

let hasOpenssl = true;
try { execFileSync('openssl', ['version']); } catch { hasOpenssl = false; }

test('real RP client talks mutual TLS and sends the v6 request format', { skip: !hasOpenssl && 'openssl saknas' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bankid-'));
  const ssl = (...args) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
  // Throwaway CA, server certificate for 127.0.0.1 and a client (relying party) certificate as .p12.
  ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '1', '-subj', '/CN=Test BankID CA');
  ssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'srv.key', '-out', 'srv.csr', '-subj', '/CN=127.0.0.1');
  fs.writeFileSync(path.join(dir, 'ext.cnf'), 'subjectAltName=IP:127.0.0.1\n');
  ssl('x509', '-req', '-in', 'srv.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'srv.pem', '-days', '1', '-extfile', 'ext.cnf');
  ssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'rp.key', '-out', 'rp.csr', '-subj', '/CN=Testforetag RP');
  ssl('x509', '-req', '-in', 'rp.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'rp.pem', '-days', '1');
  ssl('pkcs12', '-export', '-inkey', 'rp.key', '-in', 'rp.pem', '-out', 'rp.p12', '-passout', 'pass:qwerty123');
  const read = (f) => fs.readFileSync(path.join(dir, f));

  const seen = [];
  const fake = https.createServer({ key: read('srv.key'), cert: read('srv.pem'), ca: read('ca.pem'), requestCert: true, rejectUnauthorized: true }, (req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ url: req.url, body: JSON.parse(body), client: req.socket.getPeerCertificate().subject.CN });
      res.setHeader('content-type', 'application/json');
      if (req.url.endsWith('/sign')) return res.end(JSON.stringify({ orderRef: 'o1', autoStartToken: 'a1', qrStartToken: 'q1', qrStartSecret: 's1' }));
      if (req.url.endsWith('/collect')) { res.statusCode = 400; return res.end(JSON.stringify({ errorCode: 'notFound', details: 'No such order' })); }
      return res.end('{}');
    });
  });
  await new Promise((r) => { fake.listen(0, '127.0.0.1', r); });
  try {
    const client = createBankIdClient({ baseUrl: `https://127.0.0.1:${fake.address().port}/rp/v6.0`, pfx: read('rp.p12'), passphrase: 'qwerty123', ca: read('ca.pem') });
    const r = await client.sign({ endUserIp: '10.0.0.1', userVisibleData: 'Godkännande av offert 1001', userNonVisibleData: 'abc' });
    assert.equal(r.orderRef, 'o1');
    assert.equal(seen[0].url, '/rp/v6.0/sign');
    assert.equal(seen[0].client, 'Testforetag RP', 'client certificate presented');
    assert.equal(seen[0].body.endUserIp, '10.0.0.1');
    assert.equal(Buffer.from(seen[0].body.userVisibleData, 'base64').toString('utf8'), 'Godkännande av offert 1001');
    assert.equal(Buffer.from(seen[0].body.userNonVisibleData, 'base64').toString('utf8'), 'abc');
    await assert.rejects(client.collect('nope'), (e) => e.status === 404 && e.bankidCode === 'notFound');
    // Without the client certificate the server refuses the connection.
    const noCert = createBankIdClient({ baseUrl: `https://127.0.0.1:${fake.address().port}/rp/v6.0`, pfx: undefined, ca: read('ca.pem') });
    await assert.rejects(noCert.sign({ endUserIp: '1.1.1.1', userVisibleData: 'x' }), (e) => e.status === 503);
  } finally {
    fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('public view lists BankID first, drawn signature second', async () => {
  const s = await share(srv.base);
  const pub = await (await fetch(`${srv.base}/api/public/shares/${s.token}`)).json();
  assert.deepEqual(pub.signMethods, ['bankid', 'drawn']);
});

test('BankID signing: validates ROT first, then pending with QR, then signed with audit trail', async () => {
  const s = await share(srv.base);
  const startUrl = `/api/public/shares/${s.token}/bankid/start`;
  let r = await post(srv.base, startUrl, { accept: true, customer: { buyers: [{ name: 'Anna', personalNumber: '811218-9877' }], propertyId: 'Uppsala Kåbo 1:23' } });
  assert.equal(r.status, 400, 'invalid personnummer stops BankID from starting');
  r = await post(srv.base, startUrl, { accept: false, customer: ROT_CUSTOMER });
  assert.equal(r.status, 400);

  bankidLog = [];
  r = await post(srv.base, startUrl, { accept: true, customer: ROT_CUSTOMER });
  assert.equal(r.status, 200);
  const start = await r.json();
  assert.ok(start.orderRef && start.autoStartToken);
  assert.match(start.qr, /^<svg/);
  assert.match(bankidLog[0].userVisibleData, /Godkännande av offert 1001/);
  assert.match(bankidLog[0].userVisibleData, /14\s467 kr efter ROT-avdrag/);
  assert.match(bankidLog[0].userNonVisibleData, /^[0-9a-f]{64}$/, 'document hash is signed');

  const collect = (orderRef, token = s.token) => post(srv.base, `/api/public/shares/${token}/bankid/collect`, { orderRef });
  const other = await share(srv.base);
  assert.equal((await collect(start.orderRef, other.token)).status, 404, 'order is bound to its document');

  let c = await (await collect(start.orderRef)).json();
  assert.equal(c.status, 'pending');
  assert.match(c.qr, /^<svg/);
  await wait(1950); // the server collects from BankID at most every ~2 s
  c = await (await collect(start.orderRef)).json();
  assert.equal(c.status, 'complete');
  assert.equal(c.signerName, 'Test Testsson');
  assert.equal(c.personalNumber, '19900101-****');

  const own = await (await fetch(`${srv.base}/api/shares/${s.id}`, { headers: { 'x-owner-key': s.ownerKey } })).json();
  assert.equal(own.status, 'signed');
  assert.equal(own.response.method, 'BankID');
  assert.equal(own.response.personalNumber, '19900101-2385');
  assert.ok(own.response.bankid.signature && own.response.bankid.ocspResponse);
  assert.equal(own.response.customer.buyers[0].personalNumber, '19811218-9876');
  assert.equal((await post(srv.base, startUrl, { accept: true, customer: ROT_CUSTOMER })).status, 409, 'cannot sign twice');
});

test('BankID: cancel, and a document withdrawn mid-signing is not signed', async () => {
  const s = await share(srv.base, 'ata', offerDoc('none'));
  const startUrl = `/api/public/shares/${s.token}/bankid/start`;
  let start = await (await post(srv.base, startUrl, { accept: true, customer: {} })).json();
  assert.equal((await post(srv.base, `/api/public/shares/${s.token}/bankid/cancel`, { orderRef: start.orderRef })).status, 200);
  assert.equal((await post(srv.base, `/api/public/shares/${s.token}/bankid/collect`, { orderRef: start.orderRef })).status, 404);

  start = await (await post(srv.base, startUrl, { accept: true, customer: {} })).json();
  await fetch(`${srv.base}/api/shares/${s.id}/withdraw`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-owner-key': s.ownerKey }, body: '{}' });
  await post(srv.base, `/api/public/shares/${s.token}/bankid/collect`, { orderRef: start.orderRef });
  await wait(1950);
  const r = await post(srv.base, `/api/public/shares/${s.token}/bankid/collect`, { orderRef: start.orderRef });
  assert.equal(r.status, 409);
});

test('drawn signature can be turned off when BankID is on', async () => {
  const strict = await startServer({ bankid: createDemoBankId(), allowDrawnSignature: false });
  try {
    const s = await share(strict.base, 'ata', offerDoc('none'));
    const pub = await (await fetch(`${strict.base}/api/public/shares/${s.token}`)).json();
    assert.deepEqual(pub.signMethods, ['bankid']);
    const SIG = `data:image/png;base64,${Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(300, 7)]).toString('base64')}`;
    const r = await post(strict.base, `/api/public/shares/${s.token}/sign`, { signerName: 'Bo B', signatureImage: SIG, accept: true });
    assert.equal(r.status, 400);
  } finally { strict.server.close(); }
  const plain = await startServer({});
  try {
    const s = await share(plain.base);
    assert.deepEqual((await (await fetch(`${plain.base}/api/public/shares/${s.token}`)).json()).signMethods, ['drawn']);
    assert.equal((await post(plain.base, `/api/public/shares/${s.token}/bankid/start`, { accept: true, customer: ROT_CUSTOMER })).status, 404);
  } finally { plain.server.close(); }
});
