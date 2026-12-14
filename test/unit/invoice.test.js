import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateDocument, validateDocument, missingDeductionDetails, toCsv, TAX_RULES } from '../../public/shared/invoice.js';

const offer = (lines, extra = {}) => calculateDocument({ sections: [{ title: 'Offert', lines }], ...extra });

test('labour per trade + material with markup + rental + fee, 25 % VAT', () => {
  const c = offer([
    { kind: 'labor', description: 'Målare', quantity: 10, unit: 'tim', unitPriceExVat: 600 },
    { kind: 'material', description: 'Färg', quantity: 2, unit: 'st', unitCostExVat: 400 },
    { kind: 'rental', description: 'Byggställning', quantity: 3, unit: 'dag', unitPriceExVat: 300 },
    { kind: 'fee', description: 'Framkörning', quantity: 1, unitPriceExVat: 450 },
  ], { materialMarkupPercent: 15 });
  assert.equal(c.laborExVat, 6000);
  assert.equal(c.materialExVat, 920);
  assert.equal(c.rentalExVat, 900);
  assert.equal(c.feeExVat, 450);
  assert.equal(c.subtotalExVat, 8270);
  assert.equal(c.vat, 2067.5);
  assert.equal(c.toPay, 10338); // 10337.5 rounds to 10338
  assert.equal(c.margin.materialMarkupAmount, 120);
  assert.equal(c.hours, 10);
});

test('material with explicit sell price ignores markup', () => {
  const c = offer([{ kind: 'material', description: 'x', quantity: 1, unitCostExVat: 100, unitPriceExVat: 200 }], { materialMarkupPercent: 50 });
  assert.equal(c.materialExVat, 200);
});

test('ROT only on labour (not material, rental or fees)', () => {
  const c = offer([
    { kind: 'labor', quantity: 10, unitPriceExVat: 500 },
    { kind: 'material', quantity: 1, unitCostExVat: 1000 },
    { kind: 'rental', quantity: 1, unitPriceExVat: 1000 },
    { kind: 'fee', quantity: 1, unitPriceExVat: 450 },
  ], { deduction: 'ROT' });
  assert.equal(c.deduction, 1875); // 5000 * 1.25 * 0.30
  assert.equal(TAX_RULES.ROT.rate, 0.3);
});

test('RUT 50 %', () => {
  const c = offer([{ kind: 'labor', quantity: 4, unitPriceExVat: 400 }], { deduction: 'RUT' });
  assert.equal(c.deduction, 1000);
  assert.equal(c.toPay, 1000);
});

test('ROT cap per buyer, doubled with two buyers, limited by remaining space', () => {
  const lines = [{ kind: 'labor', quantity: 400, unitPriceExVat: 600 }];
  assert.equal(offer(lines, { deduction: 'ROT', buyers: 1 }).deduction, 50000);
  assert.equal(offer(lines, { deduction: 'ROT', buyers: 2 }).deduction, 90000);
  assert.equal(offer(lines, { deduction: 'ROT', buyers: 2, deductionSpaceLeft: 12000 }).deduction, 12000);
});

test('fixed-price section splits labour share; ÄTA section added on top', () => {
  const c = calculateDocument({
    sections: [
      { title: 'Offert', fixed: { priceExVat: 20000, laborSharePercent: 60, hours: 30 }, lines: [] },
      { title: 'ÄTA 1', lines: [{ kind: 'labor', quantity: 2, unitPriceExVat: 600 }] },
    ],
    deduction: 'ROT', internalHourlyCost: 300,
  });
  assert.equal(c.laborExVat, 13200);
  assert.equal(c.subtotalExVat, 21200);
  assert.equal(c.deduction, 4950); // 13200*1.25*0.3
  assert.equal(c.sections[1].subtotalExVat, 1200);
  assert.equal(c.hours, 32);
  assert.equal(c.margin.internalLaborCost, 9600);
});

test('reverse charge: no VAT, no deduction', () => {
  const c = offer([{ kind: 'labor', quantity: 10, unitPriceExVat: 500 }], { reverseCharge: true, deduction: 'ROT' });
  assert.equal(c.vat, 0);
  assert.equal(c.deduction, 0);
  assert.equal(c.toPay, 5000);
  assert.ok(c.warnings[0].includes('omvänd'));
});

test('zero-quantity lines are dropped', () => {
  const c = offer([{ kind: 'labor', quantity: 0, unitPriceExVat: 500 }, { kind: 'fee', quantity: 1, unitPriceExVat: 10 }]);
  assert.equal(c.sections[0].lines.length, 1);
});

const company = { name: 'Måleri AB', orgNumber: '556036-0793', address: 'x', fSkatt: true, vatNumber: 'SE556036079301', bankgiro: '123-4567' };

test('missing ROT details: personnummer + fastighet / BRF', () => {
  assert.ok(missingDeductionDetails({ buyers: [] }).length >= 2);
  assert.deepEqual(missingDeductionDetails({ buyers: [{ name: 'A', personalNumber: '19811218-9876' }], propertyId: 'Uppsala Kåbo 1:23' }), []);
  const brf = missingDeductionDetails({ buyers: [{ name: 'A', personalNumber: '811218-9876' }], propertyType: 'brf', brfOrgNumber: '769600-0000', apartmentNumber: '' });
  assert.ok(brf.some((m) => m.includes('organisationsnummer')));
  assert.ok(brf.some((m) => m.includes('Lägenhetsnummer')));
  assert.ok(missingDeductionDetails({ buyers: [{ personalNumber: '19811218-9877' }], propertyId: 'A 1:1' }).some((m) => m.includes('personnummer')));
});

test('validateDocument for invoice requires payment details and F-skatt', () => {
  const calc = offer([{ kind: 'labor', quantity: 1, unitPriceExVat: 500 }]);
  assert.deepEqual(validateDocument({ docType: 'faktura', company, customer: { name: 'K', address: 'y' }, calc }), []);
  const m = validateDocument({ docType: 'faktura', company: { ...company, fSkatt: false, bankgiro: '' }, customer: { name: 'K', address: 'y' }, calc });
  assert.ok(m.some((x) => x.includes('F-skatt')));
  assert.ok(m.some((x) => x.includes('Betalningsuppgifter')));
});

test('CSV export uses semicolons, decimal comma and marks ROT basis', () => {
  const c = offer([{ kind: 'labor', description: 'Målning', quantity: 1.5, unit: 'tim', unitPriceExVat: 600 }], { deduction: 'ROT' });
  const csv = toCsv(c, { number: '1001', customerName: 'Anna' });
  assert.ok(csv.startsWith('﻿'));
  assert.ok(csv.includes('1001;"Anna";"Offert";"Arbete";"Målning";1,5;"tim";600;900;"Ja"'));
  assert.ok(csv.includes('ROT-avdrag'));
});

test('öresavrundning: customer pays whole kronor, the difference is shown', () => {
  const c = offer([{ kind: 'labor', description: 'Snickare', quantity: 1.3, unit: 'tim', unitPriceExVat: 651 }]);
  // 846,30 + 25 % = 1 057,875 kr
  assert.equal(c.totalIncVat, 1057.88);
  assert.equal(c.toPay, 1058);
  assert.ok(Math.abs(c.roundingAdjustment - 0.13) < 0.006);
});
