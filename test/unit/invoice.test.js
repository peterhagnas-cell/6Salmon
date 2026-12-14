import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateQuote, validateDocument, TAX_RULES } from '../../public/shared/invoice.js';

test('hours × rate with material markup and 25 % VAT', () => {
  const c = calculateQuote({
    pricingMode: 'hours', hours: 10, hourlyRate: 500,
    materials: [{ name: 'Färg', quantity: 2, unit: 'st', unitCostExVat: 400 }],
    materialMarkupPercent: 20,
  });
  assert.equal(c.laborExVat, 5000);
  assert.equal(c.materialExVat, 960); // 2 * 480
  assert.equal(c.subtotalExVat, 5960);
  assert.equal(c.vat, 1490);
  assert.equal(c.totalIncVat, 7450);
  assert.equal(c.toPay, 7450);
  assert.equal(c.margin.materialMarkupAmount, 160);
  assert.equal(c.lines.length, 2);
});

test('ROT is 30 % of labour incl. VAT, material excluded', () => {
  const c = calculateQuote({
    pricingMode: 'hours', hours: 10, hourlyRate: 500, deduction: 'ROT',
    materials: [{ name: 'Färg', quantity: 1, unit: 'st', unitCostExVat: 1000 }],
  });
  // labour incl VAT = 6250 => 30 % = 1875
  assert.equal(c.deduction, 1875);
  assert.equal(c.totalIncVat, 7500);
  assert.equal(c.toPay, 5625);
  assert.equal(TAX_RULES.ROT.rate, 0.3);
});

test('RUT is 50 % of labour incl. VAT', () => {
  const c = calculateQuote({ pricingMode: 'hours', hours: 4, hourlyRate: 400, deduction: 'RUT' });
  assert.equal(c.laborIncVat, 2000);
  assert.equal(c.deduction, 1000);
  assert.equal(c.toPay, 1000);
});

test('ROT capped at 50 000 kr per buyer, doubled for two buyers', () => {
  const big = { pricingMode: 'hours', hours: 400, hourlyRate: 600, deduction: 'ROT' };
  // labour incl VAT 300 000 => 30 % = 90 000
  assert.equal(calculateQuote({ ...big, buyers: 1 }).deduction, 50000);
  assert.equal(calculateQuote({ ...big, buyers: 2 }).deduction, 90000);
  assert.ok(calculateQuote({ ...big, buyers: 1 }).warnings.length > 0);
});

test('remaining deduction space limits the deduction', () => {
  const c = calculateQuote({ pricingMode: 'hours', hours: 10, hourlyRate: 500, deduction: 'ROT', deductionSpaceLeft: 1000 });
  assert.equal(c.deduction, 1000);
});

test('fixed price splits labour share for ROT', () => {
  const c = calculateQuote({ pricingMode: 'fixed', fixedPriceExVat: 20000, fixedLaborSharePercent: 60, deduction: 'ROT' });
  assert.equal(c.laborExVat, 12000);
  assert.equal(c.materialExVat, 8000);
  assert.equal(c.totalIncVat, 25000);
  assert.equal(c.deduction, 4500); // 12000*1.25*0.3
  assert.equal(c.toPay, 20500);
});

test('reverse charge: no VAT and no deduction', () => {
  const c = calculateQuote({ pricingMode: 'hours', hours: 10, hourlyRate: 500, reverseCharge: true, deduction: 'ROT' });
  assert.equal(c.vat, 0);
  assert.equal(c.deduction, 0);
  assert.equal(c.deductionType, 'none');
  assert.equal(c.toPay, 5000);
  assert.ok(c.warnings[0].includes('omvänd'));
});

test('öresavrundning to whole kronor', () => {
  const c = calculateQuote({ pricingMode: 'hours', hours: 1.3, hourlyRate: 333 });
  // 432.9 * 1.25 = 541.125 => 541
  assert.equal(c.toPay, 541);
  assert.ok(Math.abs(c.roundingAdjustment + 0.125) < 0.01);
});

test('internal margin computed from own hourly cost', () => {
  const c = calculateQuote({ pricingMode: 'hours', hours: 10, hourlyRate: 600, internalHourlyCost: 350,
    materials: [{ name: 'x', quantity: 1, unitCostExVat: 100 }], materialMarkupPercent: 10 });
  assert.equal(c.margin.grossProfit, 6110 - 3600);
});

test('validateDocument lists missing ROT fields on invoice', () => {
  const calc = calculateQuote({ pricingMode: 'hours', hours: 1, hourlyRate: 500, deduction: 'ROT' });
  const missing = validateDocument({ docType: 'faktura', company: { name: 'A', orgNumber: '1', address: 'x', vatNumber: 'SE1' }, customer: { name: 'B', address: 'y' }, calc });
  assert.ok(missing.some((m) => m.includes('personnummer')));
  assert.ok(missing.some((m) => m.includes('Fastighetsbeteckning')));
  assert.deepEqual(validateDocument({ docType: 'offert', company: { name: 'A', orgNumber: '1', address: 'x' }, customer: {}, calc }), []);
});
