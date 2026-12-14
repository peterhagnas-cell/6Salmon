import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { enrichMaterials } from '../public/shared/quantities.js';
import { AppError } from './lib/errors.js';
import { createRateLimiter } from './lib/rate-limit.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(here, '..', 'public');

const MAX_IMAGES = 8;
const MAX_IMAGE_BASE64 = 7_000_000; // ~5 MB binary; the API limit is 5 MB per image

const ImageInput = z.object({
  data: z.string().min(100).max(MAX_IMAGE_BASE64),
  mediaType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
  caption: z.string().max(200).optional(),
});

const AnalyzeInput = z.object({
  images: z.array(ImageInput).min(1, 'Lägg till minst en bild.').max(MAX_IMAGES, `Max ${MAX_IMAGES} bilder per analys.`),
  description: z.string().max(4000).default(''),
  mode: z.enum(['private', 'business']).default('private'),
  includeTools: z.boolean().default(true),
  location: z.string().max(120).optional(),
  measurements: z.record(z.string(), z.union([z.number(), z.string()])).optional(),
  previousPlan: z.unknown().optional(),
  answers: z.array(z.object({ question: z.string().max(500), answer: z.string().max(1000) })).max(20).optional(),
});

const PricesInput = z.object({
  location: z.string().min(2, 'Ange ort eller postnummer.').max(120),
  items: z.array(z.object({
    id: z.string().max(40),
    name: z.string().max(200),
    spec: z.string().max(300).optional(),
    unit: z.string().max(20).optional(),
    package_label: z.string().max(80).nullable().optional(),
    purchase_label: z.string().max(80).optional(),
    search_term: z.string().max(200).optional(),
  })).min(1).max(25, 'Max 25 rader per prissökning.'),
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
  if (!r.success) {
    throw new AppError(400, r.error.issues.map((i) => i.message).join(' '));
  }
  return r.data;
}

/**
 * @param {{ai: {analyze:Function, findPrices:Function, demo:boolean, model:string},
 *          mailer?: {send:Function}|null, accessCode?: string, rateLimit?: {max:number, windowMs:number}}} deps
 */
export function createApp({ ai, mailer = null, accessCode = '', rateLimit = { max: 40, windowMs: 15 * 60_000 } }) {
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
    res.json({
      demo: ai.demo,
      model: ai.model,
      emailEnabled: Boolean(mailer),
      accessCodeRequired: Boolean(accessCode),
    });
  });

  // Optional shared access code so strangers can't spend your API credits.
  const requireAccess = (req, res, next) => {
    if (!accessCode) return next();
    if (req.get('x-access-code') === accessCode) return next();
    return next(new AppError(401, 'Fel eller saknad åtkomstkod. Ange den under Inställningar.'));
  };
  const limiter = createRateLimiter(rateLimit);

  app.post('/api/analyze', requireAccess, limiter, async (req, res, next) => {
    try {
      const input = parse(AnalyzeInput, req.body);
      const result = await ai.analyze(input);
      const plan = { ...result.plan, materials: enrichMaterials(result.plan.materials) };
      res.json({ plan, costUSD: result.costUSD, model: result.model, demo: ai.demo });
    } catch (err) { next(err); }
  });

  app.post('/api/prices', requireAccess, limiter, async (req, res, next) => {
    try {
      const input = parse(PricesInput, req.body);
      const result = await ai.findPrices(input);
      res.json({ report: result.report, costUSD: result.costUSD, model: result.model, demo: ai.demo, fetchedAt: new Date().toISOString() });
    } catch (err) { next(err); }
  });

  app.post('/api/email', requireAccess, limiter, async (req, res, next) => {
    try {
      if (!mailer) throw new AppError(501, 'E-post är inte konfigurerat på servern.');
      const input = parse(EmailInput, req.body);
      await mailer.send(input);
      res.json({ ok: true });
    } catch (err) { next(err); }
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Okänd API-väg.' }));

  app.use(express.static(PUBLIC_DIR, { extensions: ['html'], maxAge: '1h', setHeaders(res, file) {
    if (file.endsWith('sw.js') || file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
  } }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Bilderna är för stora. Försök med färre bilder.' });
    }
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Ogiltig JSON.' });
    }
    const status = err instanceof AppError ? err.status : 500;
    if (status >= 500) console.error('[error]', err);
    res.status(status).json({ error: err instanceof AppError ? err.message : 'Ett oväntat fel uppstod på servern.' });
  });

  return app;
}
