// Deterministic quantity maths shared by the browser and the server.
// Claude estimates the NET amount of each material; this module adds waste
// (spill) and rounds UP to whole purchasable packages, so the shopping list
// never comes out short.

/** Minimum waste (spill) in percent per material category. */
export const MIN_WASTE_PERCENT = Object.freeze({
  'färg': 10,
  'golv': 10,
  'kakel_klinker': 10,
  'tapet': 15,
  'spackel_fog': 10,
  'lim_tätning': 10,
  'virke_skivor': 10,
  'lister': 10,
  'isolering': 5,
  'el': 5,
  'vvs': 5,
  'fästmaterial': 10,
  'skydd_förbrukning': 0,
  'övrigt': 0,
});

export const MATERIAL_CATEGORIES = Object.freeze(Object.keys(MIN_WASTE_PERCENT));

const EPS = 1e-9;

/** Round to a sensible number of decimals for display/storage. */
export function round(value, decimals = 2) {
  const f = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * f) / f;
}

/**
 * Effective waste percent: never lower than the category minimum.
 * @param {string} category
 * @param {number|null|undefined} suggested waste percent proposed by the AI
 */
export function effectiveWastePercent(category, suggested) {
  const min = MIN_WASTE_PERCENT[category] ?? 0;
  const s = Number.isFinite(suggested) && suggested > 0 ? suggested : 0;
  return Math.min(Math.max(min, s), 100);
}

/**
 * Turn a net material need into a purchasable quantity.
 * @param {{net_quantity:number, unit:string, category:string, waste_percent?:number|null,
 *          package_size?:number|null, package_label?:string|null}} item
 * @returns {{waste_percent:number, gross_quantity:number, packages:number|null,
 *            purchase_quantity:number, purchase_label:string}}
 */
export function computePurchase(item) {
  const net = Math.max(0, Number(item.net_quantity) || 0);
  const waste = effectiveWastePercent(item.category, item.waste_percent);
  const gross = net * (1 + waste / 100);
  const size = Number(item.package_size);

  if (Number.isFinite(size) && size > 0) {
    const packages = net === 0 ? 0 : Math.ceil(gross / size - EPS);
    const label = item.package_label || `${formatNumber(size)} ${item.unit}`;
    return {
      waste_percent: waste,
      gross_quantity: round(gross),
      packages,
      purchase_quantity: round(packages * size),
      purchase_label: `${packages} st × ${label}`,
    };
  }
  // No package size known: round up to a whole unit.
  const qty = net === 0 ? 0 : Math.ceil(gross - EPS);
  return {
    waste_percent: waste,
    gross_quantity: round(gross),
    packages: null,
    purchase_quantity: qty,
    purchase_label: `${formatNumber(qty)} ${item.unit}`,
  };
}

/** Enrich every material in a plan with purchase quantities. */
export function enrichMaterials(materials = []) {
  return materials.map((m) => ({ ...m, ...computePurchase(m) }));
}

/**
 * Room areas from simple measurements (metres). Openings are subtracted from
 * wall area using standard sizes unless the user gives their own.
 */
export function roomAreas({ length, width, height, doors = 0, windows = 0,
  doorArea = 1.9, windowArea = 1.5 } = {}) {
  const L = Number(length) || 0;
  const W = Number(width) || 0;
  const H = Number(height) || 0;
  const floor = L * W;
  const perimeter = 2 * (L + W);
  const openings = (Number(doors) || 0) * doorArea + (Number(windows) || 0) * windowArea;
  const walls = Math.max(0, perimeter * H - openings);
  return {
    floor_m2: round(floor),
    ceiling_m2: round(floor),
    walls_m2: round(walls),
    perimeter_m: round(perimeter),
    // Skirting/ceiling mouldings: perimeter minus door openings (~0.9 m each)
    skirting_m: round(Math.max(0, perimeter - (Number(doors) || 0) * 0.9)),
  };
}

export function formatNumber(n, decimals = 2) {
  if (!Number.isFinite(n)) return '–';
  return new Intl.NumberFormat('sv-SE', { maximumFractionDigits: decimals }).format(n);
}
