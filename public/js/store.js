// Local persistence: settings in localStorage, projects (with photos) in IndexedDB.
// Only documents sent for signing are stored on the server.

const SETTINGS_KEY = 'byggkompis.settings.v2';

export const DEFAULT_SETTINGS = Object.freeze({
  accessCode: '',
  company: {
    name: '', orgNumber: '', vatNumber: '', fSkatt: false, address: '', phone: '', email: '', website: '',
    bankgiro: '', plusgiro: '', swish: '', iban: '', logo: '',
  },
  // Example prices – every company replaces them with its own.
  priceList: {
    laborRates: [{ name: 'Målare', price: 595 }, { name: 'Snickare', price: 650 }],
    fees: [
      { name: 'Framkörningsavgift', price: 450, unit: 'st', auto: true },
      { name: 'Bortforsling och miljöavgift', price: 950, unit: 'st', auto: false },
    ],
    rentals: [
      { name: 'Byggställning', price: 450, unit: 'dag' },
      { name: 'Golvslipmaskin', price: 890, unit: 'dag' },
      { name: 'Skylift', price: 2400, unit: 'dag' },
    ],
    materials: [],
    materialMarkupPercent: 15,
  },
  internalHourlyCost: 0,
  terms: {
    offerValidDays: 30,
    paymentDays: 30,
    consumer: 'För uppdraget gäller Hantverkarformuläret 17 (konsument). Arbete utöver offerten utförs som ÄTA efter kundens godkännande och debiteras enligt gällande prislista. ROT/RUT-avdraget är preliminärt och förutsätter att Skatteverket godkänner ansökan.',
    business: 'För uppdraget gäller AB 04 i tillämpliga delar. Arbete utöver offerten utförs som ÄTA efter beställarens godkännande och debiteras enligt gällande prislista.',
    payment: 'Betalning inom angivet antal dagar. Vid försenad betalning debiteras dröjsmålsränta enligt räntelagen.',
  },
  nextNumbers: { offert: 1001, faktura: 1001 },
  priceListConfirmed: false,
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
