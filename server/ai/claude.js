import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { PlanSchema, AtaSchema } from './schemas.js';
import { ANALYZE_SYSTEM, ATA_SYSTEM, analyzeUserText, ataUserText } from './prompts.js';
import { emptyUsage, addUsage, estimateCostUSD } from '../lib/cost.js';
import { AppError } from '../lib/errors.js';

export const DEFAULT_MODEL = 'claude-opus-5-5';
// Server-side fallback: if the primary model declines, the API retries on a
// suitable fallback model inside the same call.
const BETAS = ['server-side-fallback-2026-07-01'];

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

export function createClaudeAI({ client = new Anthropic(), model = DEFAULT_MODEL, logger = console } = {}) {
  async function structured({ label, systemText, content, format, schema, effort }) {
    try {
      const message = await client.beta.messages.create({
        model,
        max_tokens: 16000,
        betas: BETAS,
        fallbacks: 'default',
        system: [{ type: 'text', text: systemText, cache_control: { type: 'ephemeral' } }],
        output_config: { effort, format },
        messages: [{ role: 'user', content }],
      });
      checkStop(message);
      let data;
      try {
        data = schema.parse(JSON.parse(textOf(message)));
      } catch {
        throw new AppError(502, 'AI-svaret kunde inte tolkas. Försök igen.');
      }
      const usage = addUsage(emptyUsage(), message.usage);
      const costUSD = estimateCostUSD(model, usage);
      logger.info?.(`[${label}] model=${message.model} in=${usage.input_tokens} out=${usage.output_tokens} cost≈$${costUSD}`);
      return { data, usage, costUSD, model: message.model };
    } catch (err) {
      throw wrapApiError(err);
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

  return { analyze, ata, demo: false, model };
}
