// BankID signing through the official BankID Relying Party API v6.
//
// Works with a certificate from your own bank agreement or from a BankID
// reseller/agent (ombud) that issues a relying party certificate under its
// agreement. Configure with BANKID_ENV, BANKID_PFX_FILE, BANKID_PFX_PASSPHRASE
// and BANKID_CA_FILE (see .env.example). With BANKID_DEMO=1 a simulated BankID
// is used, so the flow can be tried without any agreement.
//
// API reference: https://developers.bankid.com/api-references/auth--sign/overview
import https from 'node:https';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { AppError } from './errors.js';

export const BANKID_URLS = Object.freeze({
  test: 'https://appapi2.test.bankid.com/rp/v6.0',
  prod: 'https://appapi2.bankid.com/rp/v6.0',
});

const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');

/** QR content for animated QR codes: bankid.<qrStartToken>.<seconds>.<hmac-sha256(secret, seconds)> */
export function qrData(qrStartToken, qrStartSecret, seconds) {
  const auth = crypto.createHmac('sha256', qrStartSecret).update(String(seconds)).digest('hex');
  return `bankid.${qrStartToken}.${seconds}.${auth}`;
}

// BankID error codes → Swedish messages (BankID's recommended user messages).
const ERRORS = {
  alreadyInProgress: [409, 'En underskrift för det här personnumret pågår redan. Försök igen om en stund.'],
  invalidParameters: [400, 'BankID kunde inte starta underskriften.'],
  unauthorized: [500, 'BankID-avtalet eller certifikatet är inte giltigt. Kontakta hantverkaren.'],
  notFound: [404, 'BankID-ordern finns inte längre. Försök igen.'],
  requestTimeout: [504, 'BankID svarade inte i tid. Försök igen.'],
  maintenance: [503, 'BankID har tillfälligt underhåll. Försök igen om en stund.'],
  internalError: [502, 'Internt tekniskt fel hos BankID. Försök igen.'],
};

function httpsJson(url, body, agent) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = https.request(url, {
      method: 'POST', agent, timeout: 15_000,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) },
    }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        let json = {};
        try { json = raw ? JSON.parse(raw) : {}; } catch { /* not json */ }
        if (res.statusCode >= 200 && res.statusCode < 300) return resolve(json);
        const [status, msg] = ERRORS[json.errorCode] || [502, `BankID svarade med fel (${res.statusCode}).`];
        return reject(Object.assign(new AppError(status, msg), { bankidCode: json.errorCode, details: json.details }));
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (err) => reject(Object.assign(new AppError(503, 'Kunde inte nå BankID. Försök igen.'), { cause: err })));
    req.end(data);
  });
}

/**
 * Real BankID client (mutual TLS with the relying party certificate).
 * @param {{baseUrl:string, pfx:Buffer, passphrase:string, ca:string|Buffer, request?:Function}} opts
 */
export function createBankIdClient({ baseUrl, pfx, passphrase, ca, request = httpsJson }) {
  const agent = new https.Agent({ pfx, passphrase, ca, keepAlive: true });
  const call = (method, body) => request(`${baseUrl}/${method}`, body, agent);
  return {
    demo: false,
    sign: ({ endUserIp, userVisibleData, userNonVisibleData }) => call('sign', {
      endUserIp,
      userVisibleData: b64(userVisibleData),
      ...(userNonVisibleData ? { userNonVisibleData: b64(userNonVisibleData) } : {}),
    }),
    collect: (orderRef) => call('collect', { orderRef }),
    cancel: (orderRef) => call('cancel', { orderRef }),
  };
}

/** Simulated BankID for demo mode and tests: pending twice, then complete. */
export function createDemoBankId({ user = { personalNumber: '199001012385', name: 'Test Testsson', givenName: 'Test', surname: 'Testsson' }, pendingCollects = 2 } = {}) {
  const orders = new Map();
  return {
    demo: true,
    async sign({ endUserIp, userVisibleData, userNonVisibleData }) {
      const orderRef = crypto.randomUUID();
      orders.set(orderRef, { n: 0, cancelled: false, endUserIp, userVisibleData, userNonVisibleData });
      return { orderRef, autoStartToken: crypto.randomUUID(), qrStartToken: crypto.randomUUID(), qrStartSecret: crypto.randomUUID() };
    },
    async collect(orderRef) {
      const o = orders.get(orderRef);
      if (!o) throw new AppError(404, ERRORS.notFound[1]);
      if (o.cancelled) return { orderRef, status: 'failed', hintCode: 'userCancel' };
      o.n += 1;
      if (o.n <= pendingCollects) return { orderRef, status: 'pending', hintCode: o.n === 1 ? 'outstandingTransaction' : 'userSign' };
      return {
        orderRef, status: 'complete',
        completionData: {
          user, device: { ipAddress: o.endUserIp }, bankIdIssueDate: '2026-01-01',
          signature: b64(`<demo-signatur>${o.userNonVisibleData || ''}</demo-signatur>`), ocspResponse: b64('demo'),
        },
      };
    },
    async cancel(orderRef) {
      const o = orders.get(orderRef);
      if (o) o.cancelled = true;
      return {};
    },
  };
}

/** Build the provider from environment variables; null when BankID is not configured. */
export function createBankIdFromEnv(env = process.env) {
  if (env.BANKID_DEMO === '1') return createDemoBankId();
  if (!env.BANKID_PFX_FILE) return null;
  const baseUrl = env.BANKID_URL || BANKID_URLS[env.BANKID_ENV === 'prod' ? 'prod' : 'test'];
  if (!env.BANKID_CA_FILE) throw new Error('BANKID_CA_FILE saknas: ange BankID:s rot-certifikat (PEM) för test- eller produktionsmiljön.');
  return createBankIdClient({
    baseUrl,
    pfx: fs.readFileSync(env.BANKID_PFX_FILE),
    passphrase: env.BANKID_PFX_PASSPHRASE || '',
    ca: fs.readFileSync(env.BANKID_CA_FILE),
  });
}
