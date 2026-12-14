import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { enrichMaterials } from '../public/shared/quantities.js';
import { missingDeductionDetails } from '../public/shared/invoice.js';
import { formatPersonalNumber } from '../public/shared/validate.js';
import { AppError } from './lib/errors.js';
import { createRateLimiter } from './lib/rate-limit.js';
import { createShareStore } from './lib/shares.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(here, '..', 'public');

const MAX_IMAGES = 8;
const MAX_IMAGE_BASE64 = 7_000_000; // ~5 MB binary; the API limit is 5 MB per image

const ImageInput = z.object({
  data: z.string().min(100).max(MAX_IMAGE_BASE64),
  mediaType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
  caption: z.string().max(200).optional(),
});

const PriceListNames = z.object({
  yrken: z.array(z.string().max(80)).max(50).optional(),
  avgifter: z.array(z.string().max(120)).max(100).optional(),
  hyra: z.array(z.string().max(120)).max(100).optional(),
  egna_material: z.array(z.string().max(160)).max(500).optional(),
}).optional();

const AnalyzeInput = z.object({
  images: z.array(ImageInput).min(1, 'Lägg till minst en bild.').max(MAX_IMAGES, `Max ${MAX_IMAGES} bilder per analys.`),
  description: z.string().max(4000).default(''),
  measurements: z.record(z.string(), z.union([z.number(), z.string()])).optional(),
  priceList: PriceListNames,
  previousPlan: z.unknown().optional(),
  answers: z.array(z.object({ question: z.string().max(500), answer: z.string().max(1000) })).max(20).optional(),
});

const AtaInput = z.object({
  images: z.array(ImageInput).max(4).default([]),
  description: z.string().min(3, 'Beskriv ändringen eller tillägget.').max(3000),
  jobTitle: z.string().max(200).optional(),
  priceList: PriceListNames,
});

const ShareInput = z.object({
  kind: z.enum(['offert', 'ata']),
  document: z.record(z.string(), z.unknown()),
  expiresAt: z.string().datetime().optional(),
});

const Buyer = z.object({ name: z.string().max(120).default(''), personalNumber: z.string().max(20).default('') });
const SignInput = z.object({
  signerName: z.string().trim().min(2, 'Skriv ditt namn.').max(120),
  signatureImage: z.string().startsWith('data:image/png;base64,', 'Rita din signatur.').min(200, 'Rita din signatur.').max(400_000),
  accept: z.literal(true, { message: 'Du behöver godkänna villkoren.' }),
  customer: z.object({
    email: z.string().max(200).optional(),
    phone: z.string().max(40).optional(),
    buyers: z.array(Buyer).max(2).default([]),
    propertyType: z.enum(['house', 'brf']).default('house'),
    propertyId: z.string().max(120).default(''),
    brfOrgNumber: z.string().max(20).default(''),
    apartmentNumber: z.string().max(20).default(''),
  }).prefault({}), // prefault: inner defaults still apply when customer is omitted (zod 4)
});

const EmailInput = z.object({
  to: z.string().email('Ogiltig e-postadress.'),
  subject: z.string().min(1).max(200),
  html: z.string().min(1).max(500_000),
  text: z.string().max(100_000).optional(),
  replyTo: z.string().email().optional(),
});

function parse(schema, body) {
  const r = schema.safeParse(body);
  if (!r.success) throw new AppError(400, r.error.issues.map((i) => i.message).join(' '));
  return r.data;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * @param {{ai: {analyze:Function, ata:Function, demo:boolean, model:string},
 *          shares?: ReturnType<typeof createShareStore>, mailer?: {send:Function}|null,
 *          accessCode?: string, publicUrl?: string, rateLimit?: {max:number, windowMs:number}}} deps
 */
export function createApp({ ai, shares = createShareStore(), mailer = null, accessCode = '', publicUrl = '',
  rateLimit = { max: 40, windowMs: 15 * 60_000 } }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '60mb' }));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.get('/api/config', (req, res) => {
    res.json({ demo: ai.demo, model: ai.model, emailEnabled: Boolean(mailer), accessCodeRequired: Boolean(accessCode) });
  });

  // Optional shared access code so strangers can't spend your API credits.
  const requireAccess = (req, res, next) => {
    if (!accessCode || req.get('x-access-code') === accessCode) return next();
    return next(new AppError(401, 'Fel eller saknad åtkomstkod. Ange den under Inställningar.'));
  };
  const limiter = createRateLimiter(rateLimit);
  const publicLimiter = createRateLimiter({ max: Math.max(60, rateLimit.max * 3), windowMs: rateLimit.windowMs });
  const origin = (req) => publicUrl || `${req.protocol}://${req.get('host')}`;

  // ---- AI ----
  app.post('/api/analyze', requireAccess, limiter, async (req, res, next) => {
    try {
      const input = parse(AnalyzeInput, req.body);
      const result = await ai.analyze(input);
      const plan = { ...result.plan, materials: enrichMaterials(result.plan.materials) };
      res.json({ plan, costUSD: result.costUSD, model: result.model, demo: ai.demo });
    } catch (err) { next(err); }
  });

  app.post('/api/ata', requireAccess, limiter, async (req, res, next) => {
    try {
      const input = parse(AtaInput, req.body);
      const result = await ai.ata(input);
      res.json({ ata: result.ata, costUSD: result.costUSD, model: result.model, demo: ai.demo });
    } catch (err) { next(err); }
  });

  // ---- Shares: tradesperson side ----
  app.post('/api/shares', requireAccess, limiter, (req, res, next) => {
    try {
      const input = parse(ShareInput, req.body);
      const document = structuredClone(input.document);
      if (document.calc && typeof document.calc === 'object') delete document.calc.margin; // never show margin to customer
      const created = shares.create({ kind: input.kind, document, expiresAt: input.expiresAt || null });
      res.status(201).json({ ...created, url: `${origin(req)}/s/${created.token}` });
    } catch (err) { next(err); }
  });

  const ownerKey = (req) => req.get('x-owner-key') || '';
  app.get('/api/shares/:id', requireAccess, (req, res, next) => {
    const view = shares.ownerView(req.params.id, ownerKey(req));
    if (!view) return next(new AppError(404, 'Länken finns inte (eller fel nyckel).'));
    return res.json(view);
  });
  app.post('/api/shares/:id/withdraw', requireAccess, (req, res, next) => {
    const view = shares.withdraw(req.params.id, ownerKey(req));
    if (!view) return next(new AppError(404, 'Länken finns inte (eller fel nyckel).'));
    return res.json(view);
  });

  // ---- Shares: customer side (public, the token is the secret) ----
  app.get('/api/public/shares/:token', publicLimiter, (req, res, next) => {
    const view = shares.publicView(req.params.token);
    if (!view) return next(new AppError(404, 'Länken är ogiltig eller har tagits bort.'));
    return res.json(view);
  });

  const REASONS = {
    signed: 'Dokumentet är redan godkänt.',
    declined: 'Dokumentet är redan avböjt.',
    withdrawn: 'Hantverkaren har dragit tillbaka dokumentet. Kontakta hen för en ny version.',
    expired: 'Giltighetstiden har gått ut. Kontakta hantverkaren för en ny offert.',
    not_found: 'Länken är ogiltig eller har tagits bort.',
    already_decided: 'Dokumentet är redan besvarat.',
  };

  async function notifyOwner(result, text) {
    const to = result.document?.company?.email;
    if (!mailer || !to) return;
    const what = `${result.kind === 'ata' ? 'ÄTA' : 'Offert'} ${result.document.number || ''} – ${result.document.jobTitle || ''}`;
    try {
      await mailer.send({ to, subject: `${text}: ${what}`, html: `<p>${esc(text)}: <strong>${esc(what)}</strong></p><p>Öppna appen för att se detaljerna.</p>`, text: `${text}: ${what}` });
    } catch (err) { console.warn('[notify] kunde inte mejla:', err.message); }
  }

  app.post('/api/public/shares/:token/sign', publicLimiter, async (req, res, next) => {
    try {
      const input = parse(SignInput, req.body);
      const view = shares.publicView(req.params.token, { markViewed: false });
      if (!view) throw new AppError(404, REASONS.not_found);
      if (!['sent', 'viewed'].includes(view.status)) throw new AppError(409, REASONS[view.status] || 'Dokumentet kan inte signeras.');
      const deductionType = view.document?.calc?.deductionType;
      const customer = { ...input.customer, buyers: input.customer.buyers.filter((b) => b.name || b.personalNumber) };
      if (view.kind === 'offert' && deductionType && deductionType !== 'none') {
        const missing = missingDeductionDetails(customer, deductionType);
        if (missing.length) throw new AppError(400, `Uppgifter för ${deductionType}-avdrag saknas: ${missing.join(', ')}.`);
        customer.buyers = customer.buyers.map((b) => ({ ...b, personalNumber: formatPersonalNumber(b.personalNumber) }));
      }
      const png = Buffer.from(input.signatureImage.split(',')[1], 'base64');
      if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new AppError(400, 'Signaturen kunde inte läsas.');
      const result = shares.decide(req.params.token, 'signed', {
        method: 'ritad signatur',
        signerName: input.signerName,
        signatureImage: input.signatureImage,
        customer,
        ip: req.ip,
        userAgent: String(req.get('user-agent') || '').slice(0, 300),
      });
      if (!result.ok) throw new AppError(409, REASONS[result.reason] || 'Dokumentet kan inte signeras.');
      notifyOwner(result, `${input.signerName} har godkänt`);
      res.json({ ok: true, status: result.status, decidedAt: result.decidedAt, docHash: result.docHash });
    } catch (err) { next(err); }
  });

  app.post('/api/public/shares/:token/decline', publicLimiter, async (req, res, next) => {
    try {
      const { reason = '' } = parse(z.object({ reason: z.string().max(1000).optional() }), req.body);
      const result = shares.decide(req.params.token, 'declined', { reason, ip: req.ip, userAgent: String(req.get('user-agent') || '').slice(0, 300) });
      if (!result.ok) throw new AppError(409, REASONS[result.reason] || 'Dokumentet kan inte besvaras.');
      notifyOwner(result, 'Kunden har avböjt');
      res.json({ ok: true, status: result.status, decidedAt: result.decidedAt });
    } catch (err) { next(err); }
  });

  // ---- E-mail (optional) ----
  app.post('/api/email', requireAccess, limiter, async (req, res, next) => {
    try {
      if (!mailer) throw new AppError(501, 'E-post är inte konfigurerat på servern.');
      const input = parse(EmailInput, req.body);
      await mailer.send(input);
      res.json({ ok: true });
    } catch (err) { next(err); }
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Okänd API-väg.' }));

  // Customer signing page
  app.get('/s/:token', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.sendFile(path.join(PUBLIC_DIR, 'sign.html'));
  });

  app.use(express.static(PUBLIC_DIR, { extensions: ['html'], maxAge: '1h', setHeaders(res, file) {
    if (file.endsWith('sw.js') || file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
  } }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Bilderna är för stora. Försök med färre bilder.' });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Ogiltig JSON.' });
    const status = err instanceof AppError ? err.status : 500;
    if (status >= 500) console.error('[error]', err);
    return res.status(status).json({ error: err instanceof AppError ? err.message : 'Ett oväntat fel uppstod på servern.' });
  });

  return app;
}
