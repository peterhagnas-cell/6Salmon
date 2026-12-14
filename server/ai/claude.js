import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { PlanSchema, PriceReportSchema } from './schemas.js';
import { ANALYZE_SYSTEM, PRICE_SYSTEM, analyzeUserText } from './prompts.js';
import { emptyUsage, addUsage, estimateCostUSD } from '../lib/cost.js';
import { AppError } from '../lib/errors.js';

export const DEFAULT_MODEL = 'claude-opus-5-5';
// Server-side fallback: if the primary model declines, the API retries on a
// suitable fallback model inside the same call.
const BETAS = ['server-side-fallback-2026-07-01'];

// Plain JSON schema (no helper functions) so it serialises cleanly on the beta endpoint.
const PLAN_FORMAT = { type: 'json_schema', schema: zodOutputFormat(PlanSchema).schema };
const PRICE_TOOL_SCHEMA = zodOutputFormat(PriceReportSchema).schema;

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

export function createClaudeAI({ client = new Anthropic(), model = DEFAULT_MODEL, logger = console } = {}) {
  const system = (text) => [{ type: 'text', text, cache_control: { type: 'ephemeral' } }];

  async function analyze(input) {
    const content = [];
    input.images.forEach((img, i) => {
      content.push({ type: 'text', text: `Bild ${i + 1}${img.caption ? ` – ${img.caption}` : ''}:` });
      content.push({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } });
    });
    content.push({ type: 'text', text: analyzeUserText(input) });

    try {
      const message = await client.beta.messages.create({
        model,
        max_tokens: 16000,
        betas: BETAS,
        fallbacks: 'default',
        system: system(ANALYZE_SYSTEM),
        output_config: { effort: 'high', format: PLAN_FORMAT },
        messages: [{ role: 'user', content }],
      });
      checkStop(message);
      let plan;
      try {
        plan = PlanSchema.parse(JSON.parse(textOf(message)));
      } catch {
        throw new AppError(502, 'AI-svaret kunde inte tolkas. Försök igen.');
      }
      const usage = addUsage(emptyUsage(), message.usage);
      const costUSD = estimateCostUSD(model, usage);
      logger.info?.(`[analyze] model=${message.model} images=${input.images.length} cost≈$${costUSD}`);
      return { plan, usage, costUSD, model: message.model };
    } catch (err) {
      throw wrapApiError(err);
    }
  }

  async function findPrices({ items, location }) {
    const tools = [
      {
        type: 'web_search_20260318',
        name: 'web_search',
        max_uses: 8,
        user_location: { type: 'approximate', city: location, country: 'SE', timezone: 'Europe/Stockholm' },
      },
      {
        name: 'report_prices',
        description: 'Rapportera butiker och priser som hittats för inköpslistan. Anropas en gång när sökningen är klar.',
        strict: true,
        input_schema: PRICE_TOOL_SCHEMA,
      },
    ];
    const list = items.map((it) => `- id=${it.id}: ${it.name}${it.spec ? ` (${it.spec})` : ''}; behov: ${it.purchase_label || ''}; sökord: ${it.search_term || it.name}`).join('\n');
    const messages = [{ role: 'user', content: `Ort: ${location}\n\nInköpslista:\n${list}` }];
    const usage = emptyUsage();
    let container;

    try {
      for (let turn = 0; turn < 6; turn += 1) {
        const message = await client.beta.messages.create({
          model,
          max_tokens: 16000,
          betas: BETAS,
          fallbacks: 'default',
          system: system(PRICE_SYSTEM),
          output_config: { effort: 'medium' },
          tools,
          tool_choice: { type: 'auto' },
          messages,
          ...(container ? { container } : {}),
        });
        addUsage(usage, message.usage);
        if (message.container?.id) container = message.container.id;
        if (message.stop_reason === 'refusal') checkStop(message);

        const call = message.content.find((b) => b.type === 'tool_use' && b.name === 'report_prices');
        if (call) {
          const parsed = PriceReportSchema.safeParse(call.input);
          if (!parsed.success) throw new AppError(502, 'Prisrapporten från AI:n var ofullständig. Försök igen.');
          const costUSD = estimateCostUSD(model, usage);
          logger.info?.(`[prices] model=${message.model} searches=${usage.web_search_requests} cost≈$${costUSD}`);
          return { report: parsed.data, usage, costUSD, model: message.model };
        }
        if (message.stop_reason === 'max_tokens') checkStop(message);
        // Keep the assistant turn unchanged (server tool blocks must be echoed back).
        messages.push({ role: 'assistant', content: message.content });
        if (message.stop_reason === 'pause_turn') continue;
        messages.push({ role: 'user', content: 'Anropa report_prices nu med det du har hittat.' });
      }
      throw new AppError(502, 'Prissökningen blev inte klar. Försök igen med färre rader.');
    } catch (err) {
      throw wrapApiError(err);
    }
  }

  return { analyze, findPrices, demo: false, model };
}
