// Tests the Claude integration logic against a fake SDK client (no network, no cost).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClaudeAI } from '../../server/ai/claude.js';
import { createMockAI } from '../../server/ai/mock.js';

const silent = { info() {} };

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

const usage = { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

async function demoPlan() {
  const { plan } = await createMockAI({ delayMs: 0 }).analyze({ images: [], includeTools: true });
  return plan;
}

test('analyze sends images + text and parses structured JSON', async () => {
  const plan = await demoPlan();
  const client = fakeClient([{ model: 'claude-opus-5-5', stop_reason: 'end_turn', usage, content: [{ type: 'text', text: JSON.stringify(plan) }] }]);
  const ai = createClaudeAI({ client, logger: silent });
  const out = await ai.analyze({ images: [{ data: 'AAAA', mediaType: 'image/jpeg' }], description: 'Måla om', mode: 'private', includeTools: true });
  assert.equal(out.plan.job_title, plan.job_title);
  const req = client.calls[0];
  assert.equal(req.model, 'claude-opus-5-5');
  assert.equal(req.output_config.format.type, 'json_schema');
  assert.equal(req.fallbacks, 'default');
  assert.equal(req.messages[0].content[1].type, 'image');
  assert.ok(req.messages[0].content.at(-1).text.includes('Måla om'));
  assert.ok(out.costUSD > 0);
});

test('analyze maps refusal to a 422 AppError', async () => {
  const client = fakeClient([{ stop_reason: 'refusal', usage, content: [] }]);
  const ai = createClaudeAI({ client, logger: silent });
  await assert.rejects(ai.analyze({ images: [{ data: 'A', mediaType: 'image/png' }] }), (e) => e.status === 422);
});

test('analyze rejects malformed JSON with 502', async () => {
  const client = fakeClient([{ stop_reason: 'end_turn', usage, content: [{ type: 'text', text: '{"nope":1}' }] }]);
  const ai = createClaudeAI({ client, logger: silent });
  await assert.rejects(ai.analyze({ images: [{ data: 'A', mediaType: 'image/png' }] }), (e) => e.status === 502);
});

const report = {
  stores: [{ name: 'Byggmax Uppsala', chain: 'Byggmax', address: '', url: 'https://byggmax.se' }],
  items: [{ item_id: 'm1', offers: [{ store: 'Byggmax Uppsala', product: 'Väggfärg 3 l', price_sek: 299, price_unit: 'per 3 l', url: 'https://byggmax.se/x' }] }],
  notes: '',
};

test('findPrices resumes pause_turn, nudges after end_turn, then returns the tool report', async () => {
  const paused = { stop_reason: 'pause_turn', usage: { ...usage, server_tool_use: { web_search_requests: 2 } }, container: { id: 'cnt_1' }, content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: {} }] };
  const ended = { stop_reason: 'end_turn', usage, content: [{ type: 'text', text: 'Här är priserna...' }] };
  const done = { model: 'claude-opus-5-5', stop_reason: 'tool_use', usage, content: [{ type: 'tool_use', id: 't1', name: 'report_prices', input: report }] };
  const client = fakeClient([paused, ended, done]);
  const ai = createClaudeAI({ client, logger: silent });
  const out = await ai.findPrices({ location: 'Uppsala', items: [{ id: 'm1', name: 'Väggfärg' }] });

  assert.equal(out.report.items[0].offers[0].price_sek, 299);
  assert.equal(client.calls.length, 3);
  // 2nd call: paused assistant turn echoed back, no extra user message, container reused
  assert.equal(client.calls[1].messages.length, 2);
  assert.equal(client.calls[1].container, 'cnt_1');
  // 3rd call: nudge appended after end_turn
  assert.equal(client.calls[2].messages.at(-1).role, 'user');
  const tools = client.calls[0].tools;
  assert.equal(tools[0].type, 'web_search_20260318');
  assert.equal(tools[0].user_location.city, 'Uppsala');
  assert.equal(tools[1].strict, true);
  assert.equal(client.calls[0].tool_choice.type, 'auto');
  assert.equal(out.usage.web_search_requests, 2);
});

test('findPrices gives up after max turns', async () => {
  const ended = () => ({ stop_reason: 'end_turn', usage, content: [{ type: 'text', text: '...' }] });
  const client = fakeClient(Array.from({ length: 6 }, ended));
  const ai = createClaudeAI({ client, logger: silent });
  await assert.rejects(ai.findPrices({ location: 'Lund', items: [{ id: 'm1', name: 'x' }] }), (e) => e.status === 502);
});
