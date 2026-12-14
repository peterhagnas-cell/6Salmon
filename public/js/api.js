import { loadSettings } from './store.js';

async function request(path, { method = 'GET', body, timeoutMs = 240_000, headers: extra = {} } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const headers = { 'content-type': 'application/json', ...extra };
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
  ata: (body) => request('/api/ata', { method: 'POST', body, timeoutMs: 120_000 }),
  share: (body) => request('/api/shares', { method: 'POST', body, timeoutMs: 30_000 }),
  shareStatus: (id, ownerKey) => request(`/api/shares/${encodeURIComponent(id)}`, { headers: { 'x-owner-key': ownerKey }, timeoutMs: 15_000 }),
  withdraw: (id, ownerKey) => request(`/api/shares/${encodeURIComponent(id)}/withdraw`, { method: 'POST', body: {}, headers: { 'x-owner-key': ownerKey }, timeoutMs: 15_000 }),
  email: (body) => request('/api/email', { method: 'POST', body, timeoutMs: 30_000 }),
  // Customer side (no access code needed)
  publicShare: (token) => request(`/api/public/shares/${encodeURIComponent(token)}`, { timeoutMs: 15_000 }),
  sign: (token, body) => request(`/api/public/shares/${encodeURIComponent(token)}/sign`, { method: 'POST', body, timeoutMs: 30_000 }),
  bankidStart: (token, body) => request(`/api/public/shares/${encodeURIComponent(token)}/bankid/start`, { method: 'POST', body, timeoutMs: 30_000 }),
  bankidCollect: (token, orderRef) => request(`/api/public/shares/${encodeURIComponent(token)}/bankid/collect`, { method: 'POST', body: { orderRef }, timeoutMs: 20_000 }),
  bankidCancel: (token, orderRef) => request(`/api/public/shares/${encodeURIComponent(token)}/bankid/cancel`, { method: 'POST', body: { orderRef }, timeoutMs: 10_000 }),
  decline: (token, body) => request(`/api/public/shares/${encodeURIComponent(token)}/decline`, { method: 'POST', body, timeoutMs: 30_000 }),
};
