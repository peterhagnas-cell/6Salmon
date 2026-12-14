import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { PlanSchema, AtaSchema } from './schemas.js';
import { ANALYZE_SYSTEM, ATA_SYSTEM, analyzeUserText, ataUserText } from './prompts.js';
import { emptyUsage, addUsage, estimateCostUSD } from '../lib/cost.js';
import { AppError } from '../lib/errors.js';

// Haiku is fast and cheap and handles both tasks well when the tradesperson
// checks the numbers. If its answer cannot be used, the same request is sent
// once more to a stronger model (ESCALATE). All three can be set per server.
export const DEFAULT_MODELS = Object.freeze({
  analyze: 'claude-haiku-5-5',
  ata: 'claude-haiku-5-5',
  escalate: 'claude-sonnet-5-5',
});
export const DEFAULT_MODEL = DEFAULT_MODELS.analyze;

// Server-side fallback: if the primary model declines, the API retries on a
// suitable fallback model inside the same call. Not offered for Haiku.
const BETAS = ['server-side-fallback-2026-07-01'];
const hasServerFallback = (model) => /^claude-(opus-5|sonnet-5-5|fable-5|mythos-5)/.test(model);

// An answer that parses but holds no work at all is treated as unusable.
const USABLE = {
  analyze: (plan) => plan.labor.some((l) => l.hours > 0) || plan.materials.length > 0,
  ata: (a) => a.labor.some((l) => l.hours > 0) || a.materials.length > 0 || a.rentals.length > 0,
};

// Plain JSON schemas (no helper functions) so they serialise cleanly on the beta endpoint.
const PLAN_FORMAT = { type: 'json_schema', schema: zodOutputFormat(PlanSchema).schema };
const ATA_FORMAT = { type: 'json_schema', schema: zodOutputFormat(AtaSchema).schema };

function textOf(message) {
  return message.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
}

function checkStop(message) {
  if (message.stop_reason === 'refusal') {
    throw new AppError(422, 'AI:n kunde inte behandla den här förfrågan. Prova att formulera om den.');
  }
  if (message.stop_reason === 'max_tokens') {
    throw new AppError(502, 'Svaret blev för långt. Försök med färre bilder eller ett mindre avgränsat jobb.');
  }
}

/** Translate SDK errors into user-facing Swedish messages. */
function wrapApiError(err) {
  if (err instanceof AppError) return err;
  if (err instanceof Anthropic.AuthenticationError) return new AppError(500, 'Serverns API-nyckel är ogiltig. Kontakta administratören.');
  if (err instanceof Anthropic.PermissionDeniedError) return new AppError(500, 'API-nyckeln saknar behörighet för modellen.');
  if (err instanceof Anthropic.RateLimitError) return new AppError(429, 'För många förfrågningar just nu. Vänta en stund och försök igen.');
  if (err instanceof Anthropic.BadRequestError) return new AppError(400, `Ogiltig förfrågan till AI-tjänsten: ${err.message}`);
  if (err instanceof Anthropic.APIConnectionError) return new AppError(503, 'Kunde inte nå AI-tjänsten. Kontrollera nätverket.');
  if (err instanceof Anthropic.APIError) return new AppError(502, `AI-tjänsten svarade med fel (${err.status}).`);
  return err;
}

function imageBlocks(images = []) {
  const content = [];
  images.forEach((img, i) => {
    content.push({ type: 'text', text: `Bild ${i + 1}${img.caption ? ` – ${img.caption}` : ''}:` });
    content.push({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } });
  });
  return content;
}

/**
 * @param {{client?: object, models?: Partial<typeof DEFAULT_MODELS>, model?: string, logger?: object}} opts
 *   `model` (legacy) sets the analysis model.
 */
export function createClaudeAI({ client = new Anthropic(), models = {}, model, logger = console } = {}) {
  const m = { ...DEFAULT_MODELS, ...(model ? { analyze: model } : {}), ...Object.fromEntries(Object.entries(models).filter(([, v]) => v)) };
  if (m.escalate === 'none') m.escalate = '';

  async function once({ label, model: useModel, systemText, content, format, schema, effort }) {
    const params = {
      model: useModel,
      max_tokens: 16000,
      system: [{ type: 'text', text: systemText, cache_control: { type: 'ephemeral' } }],
      output_config: { effort, format },
      messages: [{ role: 'user', content }],
    };
    if (hasServerFallback(useModel)) Object.assign(params, { betas: BETAS, fallbacks: 'default' });
    let message;
    try {
      message = await client.beta.messages.create(params);
    } catch (err) {
      throw wrapApiError(err);
    }
    const usage = addUsage(emptyUsage(), message.usage);
    const costUSD = estimateCostUSD(message.model || useModel, usage);
    logger.info?.(`[${label}] model=${message.model || useModel} in=${usage.input_tokens} out=${usage.output_tokens} cost≈$${costUSD}`);
    checkStop(message);
    let data;
    try {
      data = schema.parse(JSON.parse(textOf(message)));
    } catch {
      throw Object.assign(new AppError(502, 'AI-svaret kunde inte tolkas. Försök igen.'), { costUSD });
    }
    if (!USABLE[label](data)) throw Object.assign(new AppError(502, 'AI-svaret saknade arbete och material. Beskriv jobbet tydligare och försök igen.'), { costUSD });
    return { data, usage, costUSD, model: message.model || useModel };
  }

  // Try the task's model; if the answer is refused, cut off, malformed or empty,
  // retry once on the stronger model. Network, auth and rate-limit errors are not retried.
  async function structured(task) {
    const primary = m[task.label];
    try {
      return await once({ ...task, model: primary });
    } catch (err) {
      const retryable = err instanceof AppError && (err.status === 422 || err.status === 502);
      if (!retryable || !m.escalate || m.escalate === primary) throw err;
      logger.info?.(`[${task.label}] ${primary} gav inget användbart svar (${err.message}) – försöker med ${m.escalate}`);
      const r = await once({ ...task, model: m.escalate });
      return { ...r, costUSD: Math.round(((err.costUSD || 0) + r.costUSD) * 10000) / 10000, escalated: true };
    }
  }

  async function analyze(input) {
    const content = [...imageBlocks(input.images), { type: 'text', text: analyzeUserText(input) }];
    const r = await structured({ label: 'analyze', systemText: ANALYZE_SYSTEM, content, format: PLAN_FORMAT, schema: PlanSchema, effort: 'high' });
    return { plan: r.data, usage: r.usage, costUSD: r.costUSD, model: r.model };
  }

  async function ata(input) {
    const content = [...imageBlocks(input.images), { type: 'text', text: ataUserText(input) }];
    const r = await structured({ label: 'ata', systemText: ATA_SYSTEM, content, format: ATA_FORMAT, schema: AtaSchema, effort: 'medium' });
    return { ata: r.data, usage: r.usage, costUSD: r.costUSD, model: r.model };
  }

  return { analyze, ata, demo: false, model: m.analyze, models: m };
}
