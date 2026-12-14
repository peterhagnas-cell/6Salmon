// Local persistence: settings in localStorage, projects (with photos) in IndexedDB.
// Nothing is stored on the server.

const SETTINGS_KEY = 'byggkompis.settings.v1';

export const DEFAULT_SETTINGS = Object.freeze({
  mode: 'private',
  includeTools: true,
  location: '',
  accessCode: '',
  company: {
    name: '', orgNumber: '', vatNumber: '', fSkatt: true, address: '', phone: '', email: '',
    bankgiro: '', plusgiro: '', iban: '', website: '',
  },
  defaults: {
    hourlyRate: 550, materialMarkupPercent: 15, internalHourlyCost: 0,
    paymentDays: 30, validDays: 30, lateInterest: 'Dröjsmålsränta enligt räntelagen.',
  },
  nextNumbers: { offert: 1001, faktura: 1001 },
});

function merge(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object'
      ? merge(base[k], v) : v;
  }
  return out;
}

export function loadSettings() {
  try {
    return merge(DEFAULT_SETTINGS, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'));
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

// ---- IndexedDB ----
const DB_NAME = 'byggkompis';
const STORE = 'projects';
let dbPromise;

function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx(mode, fn) {
  return db().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    const result = fn(store);
    t.oncomplete = () => resolve(result?.result ?? result);
    t.onerror = () => reject(t.error);
  }));
}

export const projects = {
  async list() {
    const all = await tx('readonly', (s) => s.getAll());
    return (all || []).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  },
  get: (id) => tx('readonly', (s) => s.get(id)),
  async save(project) {
    project.updatedAt = Date.now();
    await tx('readwrite', (s) => s.put(project));
    return project;
  },
  remove: (id) => tx('readwrite', (s) => s.delete(id)),
  clear: () => tx('readwrite', (s) => s.clear()),
};

export function newId() {
  return (crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`);
}
