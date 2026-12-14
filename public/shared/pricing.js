// Turns an AI plan (or ÄTA suggestion) into priced lines using the company's
// OWN price list: hourly rates per trade, fees, rentals and net material prices.
// The AI's own price estimates are only a fallback and are flagged as such.
import { enrichMaterials } from './quantities.js';

export const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

export function findByName(list = [], name) {
  const n = norm(name);
  if (!n) return null;
  return list.find((x) => norm(x.name) === n)
    || list.find((x) => norm(x.name).length > 2 && (n.includes(norm(x.name)) || norm(x.name).includes(n)))
    || null;
}

let seq = 0;
const lineId = () => `l${Date.now().toString(36)}${(seq += 1)}`;

function laborLines(labor = [], priceList) {
  const rates = priceList.laborRates || [];
  return labor.filter((l) => l.hours > 0).map((l) => {
    const rate = findByName(rates, l.trade) || rates[0];
    return {
      id: lineId(), kind: 'labor', unit: 'tim', quantity: l.hours,
      description: `Arbete ${norm(rate ? rate.name : l.trade)}${l.description ? ` – ${l.description}` : ''}`,
      unitPriceExVat: rate ? rate.price : 0,
      source: rate ? 'prislista' : 'saknas',
    };
  });
}

function materialLines(materials = [], priceList) {
  return enrichMaterials(materials).map((m) => {
    const own = findByName(priceList.materials, m.name);
    const byPackage = m.packages !== null && m.packages !== undefined;
    return {
      id: lineId(), kind: 'material',
      description: byPackage && m.package_label ? `${m.name} (${m.package_label})` : m.name,
      quantity: byPackage ? m.packages : m.purchase_quantity,
      unit: byPackage ? 'st' : m.unit,
      unitCostExVat: own ? own.cost : (m.estimated_unit_cost ?? 0),
      source: own ? 'prislista' : 'uppskattat',
      ref: m.id,
    };
  });
}

function rentalLines(rentals = [], priceList) {
  return rentals.filter((r) => r.quantity > 0).map((r) => {
    const own = findByName(priceList.rentals, r.name);
    return {
      id: lineId(), kind: 'rental', description: own ? own.name : r.name, quantity: r.quantity,
      unit: own?.unit || r.unit || 'dag',
      unitPriceExVat: own ? own.price : (r.estimated_price ?? 0),
      source: own ? 'prislista' : 'uppskattat',
    };
  });
}

function feeLines(fees = [], priceList) {
  const out = [];
  const used = new Set();
  for (const f of fees) {
    const own = findByName(priceList.fees, f.name);
    if (!own || used.has(own.name)) continue;
    used.add(own.name);
    out.push({ id: lineId(), kind: 'fee', description: own.name, quantity: f.quantity || 1, unit: own.unit || 'st', unitPriceExVat: own.price, source: 'prislista' });
  }
  for (const own of priceList.fees || []) {
    if (own.auto && !used.has(own.name)) {
      out.push({ id: lineId(), kind: 'fee', description: own.name, quantity: 1, unit: own.unit || 'st', unitPriceExVat: own.price, source: 'prislista' });
    }
  }
  return out;
}

/** All priced lines for a plan or an ÄTA suggestion. */
export function linesFromPlan(plan, priceList = {}, { includeAutoFees = true } = {}) {
  const pl = includeAutoFees ? priceList : { ...priceList, fees: (priceList.fees || []).map((f) => ({ ...f, auto: false })) };
  return [
    ...laborLines(plan.labor, pl),
    ...materialLines(plan.materials, pl),
    ...rentalLines(plan.rentals, pl),
    ...feeLines(plan.fees, pl),
  ];
}

/** Names (not prices) from the price list, so the AI reuses the company's own items. */
export function priceListForAI(priceList = {}) {
  return {
    yrken: (priceList.laborRates || []).map((r) => r.name),
    avgifter: (priceList.fees || []).map((f) => `${f.name} [${f.unit || 'st'}]`),
    hyra: (priceList.rentals || []).map((r) => `${r.name} [${r.unit || 'dag'}]`),
    egna_material: (priceList.materials || []).map((m) => `${m.name} [${m.unit || 'st'}]`),
  };
}
