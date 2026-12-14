// Tests the Claude integration logic against a fake SDK client (no network, no cost).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClaudeAI } from '../../server/ai/claude.js';
import { createMockAI } from '../../server/ai/mock.js';

const silent = { info() {} };
const usage = { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

function fakeClient(responses) {
  const calls = [];
  return {
    calls,
    beta: { messages: { async create(params) {
      calls.push(structuredClone(params));
      const next = responses.shift();
      if (!next) throw new Error('no more fake responses');
      return next;
    } } },
  };
}
const mock = createMockAI({ delayMs: 0 });

test('analyze sends images, price list names and parses structured JSON', async () => {
  const { plan } = await mock.analyze({});
  const client = fakeClient([{ model: 'claude-opus-5-5', stop_reason: 'end_turn', usage, content: [{ type: 'text', text: JSON.stringify(plan) }] }]);
  const ai = createClaudeAI({ client, logger: silent });
  const out = await ai.analyze({ images: [{ data: 'AAAA', mediaType: 'image/jpeg' }], description: 'Måla sovrum', priceList: { yrken: ['Målare'] } });
  assert.equal(out.plan.job_title, plan.job_title);
  const req = client.calls[0];
  assert.equal(req.model, 'claude-opus-5-5');
  assert.equal(req.output_config.format.type, 'json_schema');
  assert.equal(req.output_config.effort, 'high');
  assert.equal(req.fallbacks, 'default');
  assert.equal(req.tools, undefined, 'no web search any more');
  assert.equal(req.messages[0].content[1].type, 'image');
  const text = req.messages[0].content.at(-1).text;
  assert.ok(text.includes('Måla sovrum') && text.includes('Målare'));
  assert.ok(out.costUSD > 0);
});

test('ata uses its own schema at medium effort, works without images', async () => {
  const { ata } = await mock.ata({ description: 'list' });
  const client = fakeClient([{ model: 'claude-opus-5-5', stop_reason: 'end_turn', usage, content: [{ type: 'text', text: JSON.stringify(ata) }] }]);
  const ai = createClaudeAI({ client, logger: silent });
  const out = await ai.ata({ images: [], description: 'Byt listen i hallen', jobTitle: 'Målning hall' });
  assert.equal(out.ata.type, 'Tillägg');
  assert.equal(client.calls[0].output_config.effort, 'medium');
  assert.equal(client.calls[0].messages[0].content.length, 1);
  assert.ok(client.calls[0].output_config.format.schema.properties.customer_description);
});

test('refusal maps to 422, malformed JSON to 502', async () => {
  const ai1 = createClaudeAI({ client: fakeClient([{ stop_reason: 'refusal', usage, content: [] }]), logger: silent });
  await assert.rejects(ai1.analyze({ images: [{ data: 'A', mediaType: 'image/png' }] }), (e) => e.status === 422);
  const ai2 = createClaudeAI({ client: fakeClient([{ stop_reason: 'end_turn', usage, content: [{ type: 'text', text: '{"nope":1}' }] }]), logger: silent });
  await assert.rejects(ai2.ata({ description: 'x' }), (e) => e.status === 502);
});

test('max_tokens maps to a clear 502', async () => {
  const ai = createClaudeAI({ client: fakeClient([{ stop_reason: 'max_tokens', usage, content: [] }]), logger: silent });
  await assert.rejects(ai.analyze({ images: [] }), (e) => e.status === 502 && /för långt/.test(e.message));
});
