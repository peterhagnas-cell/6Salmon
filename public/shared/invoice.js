// Quote (offert) / invoice (faktura) calculations for Swedish tradespeople.
// Pure functions, shared by the browser UI and the server tests.
//
// Rules (inkomstår 2026, verify yearly at skatteverket.se):
//  - ROT: 30 % of the labour cost incl. VAT, max 50 000 kr per buyer and year.
//  - RUT: 50 % of the labour cost incl. VAT, max 75 000 kr per buyer and year
//    (ROT + RUT together max 75 000 kr).
//  - Material, travel and other costs never qualify.
//  - Omvänd betalningsskyldighet (reverse charge) for construction services
//    sold to another construction company: no VAT on the invoice, no ROT/RUT.

export const TAX_RULES = Object.freeze({
  year: 2026,
  vatRate: 0.25,
  ROT: { rate: 0.30, capPerBuyer: 50000 },
  RUT: { rate: 0.50, capPerBuyer: 75000 },
});

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

/**
 * @typedef {Object} QuoteInput
 * @property {'hours'|'fixed'} pricingMode
 * @property {number} [hours]               worked/estimated hours
 * @property {number} [hourlyRate]          kr/h excl. VAT
 * @property {number} [fixedPriceExVat]     total excl. VAT (fixed mode)
 * @property {number} [fixedLaborSharePercent] share of fixed price that is labour
 * @property {{name:string, quantity:number, unit:string, unitCostExVat:number}[]} [materials]
 * @property {number} [materialMarkupPercent] påslag on material purchase price
 * @property {number} [otherCostsExVat]     travel, disposal etc. (no deduction)
 * @property {'none'|'ROT'|'RUT'} [deduction]
 * @property {1|2} [buyers]                 number of buyers sharing the deduction
 * @property {number|null} [deductionSpaceLeft] remaining deduction space (all buyers) if known
 * @property {boolean} [reverseCharge]      omvänd byggmoms
 * @property {number} [internalHourlyCost]  own cost per hour (for margin, never printed)
 */

/** Calculate every amount needed for an offer or invoice. */
export function calculateQuote(input = {}) {
  const reverseCharge = Boolean(input.reverseCharge);
  const vatRate = reverseCharge ? 0 : TAX_RULES.vatRate;
  const markup = Math.max(0, num(input.materialMarkupPercent)) / 100;
  const lines = [];

  let laborExVat = 0;
  let materialExVat = 0;
  let materialPurchaseExVat = 0;

  if (input.pricingMode === 'fixed') {
    const total = Math.max(0, num(input.fixedPriceExVat));
    const share = Math.min(100, Math.max(0, num(input.fixedLaborSharePercent, 100))) / 100;
    laborExVat = total * share;
    materialExVat = total - laborExVat;
    lines.push({ kind: 'labor', description: 'Arbete enligt fast pris', quantity: 1, unit: 'st',
      unitPriceExVat: r2(laborExVat), amountExVat: r2(laborExVat) });
    if (materialExVat > 0) {
      lines.push({ kind: 'material', description: 'Material och förbrukning (ingår i fast pris)',
        quantity: 1, unit: 'st', unitPriceExVat: r2(materialExVat), amountExVat: r2(materialExVat) });
    }
    // Purchase cost is unknown inside a fixed price unless materials are given.
    materialPurchaseExVat = (input.materials || []).reduce(
      (s, m) => s + num(m.quantity) * num(m.unitCostExVat), 0);
  } else {
    const hours = Math.max(0, num(input.hours));
    const rate = Math.max(0, num(input.hourlyRate));
    laborExVat = hours * rate;
    lines.push({ kind: 'labor', description: 'Arbete', quantity: r2(hours), unit: 'tim',
      unitPriceExVat: r2(rate), amountExVat: r2(laborExVat) });
    for (const m of input.materials || []) {
      const qty = Math.max(0, num(m.quantity));
      const cost = Math.max(0, num(m.unitCostExVat));
      const price = cost * (1 + markup);
      materialPurchaseExVat += qty * cost;
      materialExVat += qty * price;
      if (qty > 0) {
        lines.push({ kind: 'material', description: m.name, quantity: r2(qty), unit: m.unit || 'st',
          unitPriceExVat: r2(price), amountExVat: r2(qty * price) });
      }
    }
  }

  const otherExVat = Math.max(0, num(input.otherCostsExVat));
  if (otherExVat > 0) {
    lines.push({ kind: 'other', description: 'Resor, transport och övrigt', quantity: 1, unit: 'st',
      unitPriceExVat: r2(otherExVat), amountExVat: r2(otherExVat) });
  }

  const subtotalExVat = laborExVat + materialExVat + otherExVat;
  const vat = subtotalExVat * vatRate;
  const totalIncVat = subtotalExVat + vat;
  const laborIncVat = laborExVat * (1 + vatRate);

  // Tax deduction (only for private buyers, never with reverse charge).
  let deductionType = input.deduction === 'ROT' || input.deduction === 'RUT' ? input.deduction : 'none';
  const warnings = [];
  if (deductionType !== 'none' && reverseCharge) {
    warnings.push('ROT/RUT kan inte kombineras med omvänd betalningsskyldighet. Avdraget har tagits bort.');
    deductionType = 'none';
  }
  let deduction = 0;
  let deductionCap = 0;
  if (deductionType !== 'none') {
    const rule = TAX_RULES[deductionType];
    const buyers = Math.min(2, Math.max(1, Math.round(num(input.buyers, 1))));
    deductionCap = rule.capPerBuyer * buyers;
    if (input.deductionSpaceLeft !== null && input.deductionSpaceLeft !== undefined
        && input.deductionSpaceLeft !== '' && Number.isFinite(Number(input.deductionSpaceLeft))) {
      deductionCap = Math.min(deductionCap, Math.max(0, Number(input.deductionSpaceLeft)));
    }
    const uncapped = laborIncVat * rule.rate;
    deduction = Math.min(uncapped, deductionCap);
    if (uncapped > deductionCap) {
      warnings.push(`${deductionType}-avdraget är begränsat till taket ${deductionCap.toLocaleString('sv-SE')} kr.`);
    }
    // Skatteverket pays whole kronor.
    deduction = Math.floor(deduction);
  }

  const toPayExact = totalIncVat - deduction;
  const toPay = Math.round(toPayExact);
  const roundingAdjustment = toPay - toPayExact;

  // Internal margin (never printed on the customer document).
  const internalLaborCost = Math.max(0, num(input.internalHourlyCost)) * Math.max(0, num(input.hours));
  const materialMarkupAmount = input.pricingMode === 'fixed' ? 0 : materialExVat - materialPurchaseExVat;
  const totalCostExVat = internalLaborCost + materialPurchaseExVat;
  const grossProfit = subtotalExVat - totalCostExVat;

  return {
    lines,
    vatRate,
    reverseCharge,
    laborExVat: r2(laborExVat),
    laborIncVat: r2(laborIncVat),
    materialExVat: r2(materialExVat),
    otherExVat: r2(otherExVat),
    subtotalExVat: r2(subtotalExVat),
    vat: r2(vat),
    totalIncVat: r2(totalIncVat),
    deductionType,
    deduction: r2(deduction),
    deductionCap,
    roundingAdjustment: r2(roundingAdjustment),
    toPay,
    margin: {
      materialPurchaseExVat: r2(materialPurchaseExVat),
      materialMarkupAmount: r2(materialMarkupAmount),
      internalLaborCost: r2(internalLaborCost),
      grossProfit: r2(grossProfit),
      grossMarginPercent: subtotalExVat > 0 ? r2((grossProfit / subtotalExVat) * 100) : 0,
    },
    warnings,
  };
}

/** Check that the document has the fields Swedish law and Skatteverket require. */
export function validateDocument({ docType, company = {}, customer = {}, calc }) {
  const missing = [];
  if (!company.name) missing.push('Företagsnamn');
  if (!company.orgNumber) missing.push('Organisationsnummer');
  if (!company.address) missing.push('Företagets adress');
  if (docType === 'faktura') {
    if (!company.vatNumber && !calc?.reverseCharge) missing.push('Momsregistreringsnummer');
    if (!company.vatNumber && calc?.reverseCharge) missing.push('Ditt momsregistreringsnummer');
    if (!customer.name) missing.push('Kundens namn');
    if (!customer.address) missing.push('Kundens adress');
    if (calc?.reverseCharge && !customer.vatNumber) missing.push('Kundens momsregistreringsnummer (omvänd moms)');
    if (calc && calc.deductionType !== 'none') {
      if (!customer.personalNumber) missing.push('Kundens personnummer (för ROT/RUT)');
      if (calc.deductionType === 'ROT' && !customer.propertyId) {
        missing.push('Fastighetsbeteckning eller BRF:s org.nr + lägenhetsnummer (för ROT)');
      }
    }
  }
  return missing;
}

/** Format kronor, e.g. 12 345,50 kr */
export function kr(n, decimals = 2) {
  return `${new Intl.NumberFormat('sv-SE', {
    minimumFractionDigits: decimals, maximumFractionDigits: decimals,
  }).format(Number(n) || 0)} kr`;
}
