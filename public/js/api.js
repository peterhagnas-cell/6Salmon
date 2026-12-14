import { loadSettings } from './store.js';

async function request(path, { method = 'GET', body, timeoutMs = 240_000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const headers = { 'content-type': 'application/json' };
  const code = loadSettings().accessCode;
  if (code) headers['x-access-code'] = code;
  let res;
  try {
    res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: ctrl.signal });
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('Det tog för lång tid. Kontrollera uppkopplingen och försök igen.');
    throw new Error('Ingen kontakt med servern. Är du uppkopplad?');
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try { data = await res.json(); } catch { /* not json */ }
  if (!res.ok) throw Object.assign(new Error(data?.error || `Serverfel (${res.status}).`), { status: res.status });
  return data;
}

export const api = {
  config: () => request('/api/config', { timeoutMs: 10_000 }),
  analyze: (body) => request('/api/analyze', { method: 'POST', body }),
  prices: (body) => request('/api/prices', { method: 'POST', body, timeoutMs: 300_000 }),
  email: (body) => request('/api/email', { method: 'POST', body, timeoutMs: 30_000 }),
};
