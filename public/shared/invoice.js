// Offert / ÄTA / fakturaunderlag calculations for Swedish tradespeople.
// Pure functions, shared by the browser, the signing page and the server tests.
//
// Rules (inkomstår 2026, verify yearly at skatteverket.se):
//  - ROT: 30 % of the labour cost incl. VAT, max 50 000 kr per buyer and year.
//  - RUT: 50 % of the labour cost incl. VAT, max 75 000 kr per buyer and year
//    (ROT + RUT together max 75 000 kr).
//  - Material, machine/scaffold rental, travel and other fees never qualify.
//  - Omvänd betalningsskyldighet for construction services sold to another
//    construction company: no VAT, no ROT/RUT.
import { validPersonalNumber, validPropertyId, validOrgNumber } from './validate.js';

export const TAX_RULES = Object.freeze({
  year: 2026,
  vatRate: 0.25,
  ROT: { rate: 0.30, capPerBuyer: 50000 },
  RUT: { rate: 0.50, capPerBuyer: 75000 },
});

export const LINE_KINDS = Object.freeze({
  labor: 'Arbete',
  material: 'Material',
  rental: 'Hyra av maskiner/ställning',
  fee: 'Avgifter',
  other: 'Övrigt',
});

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const num = (v, d = 0) => (v !== '' && v !== null && Number.isFinite(Number(v)) ? Number(v) : d);

/**
 * Price one line. Materials are sold at own purchase price + markup unless a
 * sell price is given. Everything else uses unitPriceExVat (from the price list).
 */
export function priceLine(line, materialMarkupPercent = 0) {
  const quantity = Math.max(0, num(line.quantity));
  const cost = Math.max(0, num(line.unitCostExVat));
  let unitPrice;
  if (line.kind === 'material' && (line.unitPriceExVat === undefined || line.unitPriceExVat === null || line.unitPriceExVat === '')) {
    unitPrice = cost * (1 + Math.max(0, num(materialMarkupPercent)) / 100);
  } else {
    unitPrice = Math.max(0, num(line.unitPriceExVat));
  }
  return {
    kind: line.kind || 'other',
    description: line.description || '',
    quantity: r2(quantity),
    unit: line.unit || 'st',
    unitPriceExVat: r2(unitPrice),
    amountExVat: r2(quantity * unitPrice),
    purchaseExVat: line.kind === 'material' ? r2(quantity * cost) : 0,
    hours: line.kind === 'labor' ? quantity : 0,
  };
}

/**
 * @param {{
 *   sections: {title:string, lines:object[], fixed?:{priceExVat:number, laborSharePercent:number, hours?:number}|null}[],
 *   materialMarkupPercent?: number,
 *   deduction?: 'none'|'ROT'|'RUT', buyers?: number, deductionSpaceLeft?: number|null,
 *   reverseCharge?: boolean, internalHourlyCost?: number,
 * }} input
 */
export function calculateDocument(input = {}) {
  const reverseCharge = Boolean(input.reverseCharge);
  const vatRate = reverseCharge ? 0 : TAX_RULES.vatRate;
  const markup = num(input.materialMarkupPercent);
  const byKind = { labor: 0, material: 0, rental: 0, fee: 0, other: 0 };
  let purchase = 0;
  let hours = 0;

  const sections = (input.sections || []).map((section) => {
    let lines;
    if (section.fixed) {
      const total = Math.max(0, num(section.fixed.priceExVat));
      const share = Math.min(100, Math.max(0, num(section.fixed.laborSharePercent, 100))) / 100;
      const labor = r2(total * share);
      lines = [{ kind: 'labor', description: 'Arbete enligt fast pris', quantity: 1, unit: 'st', unitPriceExVat: labor, amountExVat: labor, purchaseExVat: 0, hours: 0 }];
      if (total - labor > 0) {
        const rest = r2(total - labor);
        lines.push({ kind: 'material', description: 'Material, hyra och övrigt enligt fast pris', quantity: 1, unit: 'st', unitPriceExVat: rest, amountExVat: rest, purchaseExVat: 0, hours: 0 });
      }
      hours += Math.max(0, num(section.fixed.hours));
      purchase += (section.lines || []).filter((l) => l.kind === 'material')
        .reduce((s, l) => s + num(l.quantity) * num(l.unitCostExVat), 0);
    } else {
      lines = (section.lines || []).map((l) => priceLine(l, markup)).filter((l) => l.quantity > 0);
      lines.forEach((l) => { purchase += l.purchaseExVat; hours += l.hours; });
    }
    lines.forEach((l) => { byKind[l.kind] = (byKind[l.kind] || 0) + l.amountExVat; });
    const subtotal = lines.reduce((s, l) => s + l.amountExVat, 0);
    return { title: section.title, fixed: Boolean(section.fixed), lines, subtotalExVat: r2(subtotal) };
  });

  const subtotalExVat = Object.values(byKind).reduce((a, b) => a + b, 0);
  const vat = subtotalExVat * vatRate;
  const totalIncVat = subtotalExVat + vat;
  const laborIncVat = byKind.labor * (1 + vatRate);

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
    if (input.deductionSpaceLeft !== null && input.deductionSpaceLeft !== undefined && input.deductionSpaceLeft !== '') {
      deductionCap = Math.min(deductionCap, Math.max(0, num(input.deductionSpaceLeft)));
    }
    const uncapped = laborIncVat * rule.rate;
    if (uncapped > deductionCap) {
      warnings.push(`${deductionType}-avdraget är begränsat till ${deductionCap.toLocaleString('sv-SE')} kr.`);
    }
    deduction = Math.floor(Math.min(uncapped, deductionCap)); // Skatteverket pays whole kronor
  }

  const toPayExact = totalIncVat - deduction;
  const toPay = Math.round(toPayExact);
  const internalLaborCost = Math.max(0, num(input.internalHourlyCost)) * hours;
  const grossProfit = subtotalExVat - purchase - internalLaborCost;

  return {
    sections,
    vatRate,
    reverseCharge,
    laborExVat: r2(byKind.labor),
    laborIncVat: r2(laborIncVat),
    materialExVat: r2(byKind.material),
    rentalExVat: r2(byKind.rental),
    feeExVat: r2(byKind.fee + byKind.other),
    hours: r2(hours),
    subtotalExVat: r2(subtotalExVat),
    vat: r2(vat),
    totalIncVat: r2(totalIncVat),
    deductionType,
    deduction: r2(deduction),
    deductionCap,
    roundingAdjustment: r2(toPay - toPayExact),
    toPay,
    margin: {
      materialPurchaseExVat: r2(purchase),
      materialMarkupAmount: r2(byKind.material - purchase),
      internalLaborCost: r2(internalLaborCost),
      grossProfit: r2(grossProfit),
      grossMarginPercent: subtotalExVat > 0 ? r2((grossProfit / subtotalExVat) * 100) : 0,
    },
    warnings,
  };
}

/** What a valid offert / ÄTA / fakturaunderlag needs. Returns human-readable missing items. */
export function validateDocument({ docType, company = {}, customer = {}, calc }) {
  const missing = [];
  if (!company.name) missing.push('Företagsnamn (Inställningar)');
  if (!company.orgNumber) missing.push('Organisationsnummer (Inställningar)');
  else if (!validOrgNumber(company.orgNumber) && !validPersonalNumber(company.orgNumber)) missing.push('Organisationsnumret verkar felaktigt');
  if (!company.address) missing.push('Företagets adress (Inställningar)');
  if (!company.fSkatt) missing.push('F-skattsedel (bocka i under Inställningar om ni har F-skatt)');
  if (!customer.name) missing.push('Kundens namn');
  if (docType === 'faktura') {
    if (!company.vatNumber) missing.push('Momsregistreringsnummer (Inställningar)');
    if (!company.bankgiro && !company.plusgiro && !company.swish && !company.iban) missing.push('Betalningsuppgifter: bankgiro, plusgiro, Swish eller IBAN (Inställningar)');
    if (!customer.address) missing.push('Kundens adress');
    if (calc?.reverseCharge && !customer.vatNumber) missing.push('Kundens momsregistreringsnummer (omvänd moms)');
    if (calc && calc.deductionType !== 'none') missing.push(...missingDeductionDetails(customer, calc.deductionType));
  }
  return missing;
}

/** ROT/RUT details Skatteverket needs from the buyer(s). */
export function missingDeductionDetails(customer = {}, deductionType = 'ROT') {
  const missing = [];
  const buyers = (customer.buyers || []).filter((b) => b && (b.name || b.personalNumber));
  if (!buyers.length) missing.push(`Köparens namn och personnummer (för ${deductionType})`);
  buyers.forEach((b, i) => {
    if (!validPersonalNumber(b.personalNumber)) missing.push(`Giltigt personnummer för köpare ${i + 1}`);
  });
  if (deductionType === 'ROT') {
    if (customer.propertyType === 'brf') {
      if (!validOrgNumber(customer.brfOrgNumber)) missing.push('Bostadsrättsföreningens organisationsnummer');
      if (!customer.apartmentNumber) missing.push('Lägenhetsnummer (Skatteverkets fyrsiffriga)');
    } else if (!validPropertyId(customer.propertyId)) {
      missing.push('Fastighetsbeteckning (t.ex. Uppsala Kåbo 1:23)');
    }
  }
  return missing;
}

/** Semicolon-separated CSV (Swedish Excel/Fortnox friendly) of the invoice basis. */
export function toCsv(calc, { number = '', customerName = '' } = {}) {
  const f = (n) => String(r2(n)).replace('.', ',');
  const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const rows = [['Fakturanr', 'Kund', 'Avsnitt', 'Typ', 'Beskrivning', 'Antal', 'Enhet', 'À-pris exkl. moms', 'Belopp exkl. moms', 'Grund för ROT/RUT']];
  calc.sections.forEach((s) => s.lines.forEach((l) => rows.push([
    number, customerName, s.title, LINE_KINDS[l.kind] || l.kind, l.description, f(l.quantity), l.unit,
    f(l.unitPriceExVat), f(l.amountExVat), l.kind === 'labor' && calc.deductionType !== 'none' ? 'Ja' : 'Nej',
  ])));
  rows.push([], ['', '', '', '', 'Summa exkl. moms', '', '', '', f(calc.subtotalExVat)]);
  rows.push(['', '', '', '', calc.reverseCharge ? 'Moms (omvänd betalningsskyldighet)' : 'Moms 25 %', '', '', '', f(calc.vat)]);
  if (calc.deduction) rows.push(['', '', '', '', `${calc.deductionType}-avdrag`, '', '', '', f(-calc.deduction)]);
  rows.push(['', '', '', '', 'Att betala', '', '', '', f(calc.toPay)]);
  return `﻿${rows.map((r) => r.map((c, i) => (i === 0 || /^[\d,-]+$/.test(c) ? c : q(c))).join(';')).join('\r\n')}`;
}

/** Format kronor, e.g. 12 345,50 kr */
export function kr(n, decimals = 2) {
  return `${new Intl.NumberFormat('sv-SE', {
    minimumFractionDigits: decimals, maximumFractionDigits: decimals,
  }).format(Number(n) || 0)} kr`;
}
