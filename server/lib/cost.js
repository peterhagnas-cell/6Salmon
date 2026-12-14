// Rough per-request cost tracking (USD list prices, verify at claude.com/pricing).
const PRICES = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};
const WEB_SEARCH_USD = 10 / 1000;

export function emptyUsage() {
  return { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, web_search_requests: 0 };
}

export function addUsage(acc, usage) {
  if (!usage) return acc;
  acc.input_tokens += usage.input_tokens || 0;
  acc.output_tokens += usage.output_tokens || 0;
  acc.cache_read_input_tokens += usage.cache_read_input_tokens || 0;
  acc.cache_creation_input_tokens += usage.cache_creation_input_tokens || 0;
  acc.web_search_requests += usage.server_tool_use?.web_search_requests || 0;
  return acc;
}

export function estimateCostUSD(model, u) {
  const p = PRICES[model] || PRICES['claude-opus-5-5'];
  const usd = (u.input_tokens * p.input + u.output_tokens * p.output
    + u.cache_read_input_tokens * p.cacheRead + u.cache_creation_input_tokens * p.cacheWrite) / 1e6
    + u.web_search_requests * WEB_SEARCH_USD;
  return Math.round(usd * 10000) / 10000;
}
