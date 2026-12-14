import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linesFromPlan, findByName } from '../../public/shared/pricing.js';

const priceList = {
  laborRates: [{ name: 'Målare', price: 595 }, { name: 'Snickare', price: 650 }],
  fees: [{ name: 'Framkörningsavgift', price: 450, unit: 'st', auto: true }, { name: 'Bortforsling', price: 900, unit: 'st' }],
  rentals: [{ name: 'Byggställning', price: 350, unit: 'dag' }],
  materials: [{ name: 'Väggfärg glans 7', unit: 'st', cost: 489 }],
};

const plan = {
  labor: [{ trade: 'Målare', hours: 12, description: 'väggar' }, { trade: 'Okänd', hours: 2, description: '' }],
  materials: [
    { id: 'm1', name: 'Väggfärg glans 7', net_quantity: 8, unit: 'l', category: 'färg', waste_percent: 10, package_size: 3, package_label: '3 l burk', estimated_unit_cost: 300 },
    { id: 'm2', name: 'Spackel', net_quantity: 1, unit: 'l', category: 'spackel_fog', waste_percent: 10, package_size: null, package_label: null, estimated_unit_cost: 80 },
  ],
  rentals: [{ name: 'Byggställning', quantity: 4, unit: 'dag', estimated_price: 999 }, { name: 'Skylift', quantity: 1, unit: 'dag', estimated_price: 2500 }],
  fees: [{ name: 'Bortforsling', quantity: 1 }],
};

test('own price list wins over AI estimates', () => {
  const lines = linesFromPlan(plan, priceList);
  const labor = lines.filter((l) => l.kind === 'labor');
  assert.equal(labor[0].unitPriceExVat, 595);
  assert.equal(labor[1].unitPriceExVat, 595); // unknown trade -> first rate
  const paint = lines.find((l) => l.ref === 'm1');
  assert.equal(paint.unitCostExVat, 489);
  assert.equal(paint.source, 'prislista');
  assert.equal(paint.quantity, 3); // 8 l +10 % = 8.8 l -> 3 × 3 l
  const spackel = lines.find((l) => l.ref === 'm2');
  assert.equal(spackel.source, 'uppskattat');
  assert.equal(spackel.quantity, 2); // 1.1 l rounded up
  const rental = lines.filter((l) => l.kind === 'rental');
  assert.equal(rental[0].unitPriceExVat, 350);
  assert.equal(rental[1].unitPriceExVat, 2500);
  const fees = lines.filter((l) => l.kind === 'fee').map((l) => l.description);
  assert.deepEqual(fees, ['Bortforsling', 'Framkörningsavgift']);
});

test('auto fees can be left out (e.g. for ÄTA)', () => {
  const lines = linesFromPlan({ ...plan, fees: [] }, priceList, { includeAutoFees: false });
  assert.equal(lines.filter((l) => l.kind === 'fee').length, 0);
});

test('findByName is case/space insensitive', () => {
  assert.equal(findByName(priceList.rentals, '  byggställning ').price, 350);
  assert.equal(findByName(priceList.rentals, 'Golvslip'), null);
});
