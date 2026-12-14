import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computePurchase, effectiveWastePercent, roomAreas, enrichMaterials } from '../../public/shared/quantities.js';

test('paint: waste added and rounded up to whole cans', () => {
  // 8.1 l net, 10 % waste => 8.91 l => 3 cans of 3 l (9 l)
  const r = computePurchase({ net_quantity: 8.1, unit: 'l', category: 'färg', waste_percent: 10, package_size: 3 });
  assert.equal(r.packages, 3);
  assert.equal(r.purchase_quantity, 9);
  assert.equal(r.gross_quantity, 8.91);
});

test('exact package multiple does not round up an extra package', () => {
  // 10 m² floor + 10 % = 11 m², packs of 2.2 m² => exactly 5 packs
  const r = computePurchase({ net_quantity: 10, unit: 'm²', category: 'golv', waste_percent: 10, package_size: 2.2 });
  assert.equal(r.packages, 5);
});

test('waste never below category minimum', () => {
  assert.equal(effectiveWastePercent('tapet', 5), 15);
  assert.equal(effectiveWastePercent('golv', 15), 15);
  assert.equal(effectiveWastePercent('övrigt', null), 0);
  assert.equal(effectiveWastePercent('okänd', 3), 3);
});

test('no package size: rounds up to whole unit', () => {
  const r = computePurchase({ net_quantity: 12.2, unit: 'm', category: 'lister', waste_percent: 0 });
  // 12.2 * 1.10 = 13.42 => 14 m
  assert.equal(r.purchase_quantity, 14);
  assert.equal(r.packages, null);
});

test('zero quantity gives zero packages', () => {
  const r = computePurchase({ net_quantity: 0, unit: 'l', category: 'färg', package_size: 3 });
  assert.equal(r.packages, 0);
  assert.equal(r.purchase_quantity, 0);
});

test('room areas subtract doors and windows', () => {
  const a = roomAreas({ length: 4, width: 3, height: 2.5, doors: 1, windows: 1 });
  assert.equal(a.floor_m2, 12);
  assert.equal(a.perimeter_m, 14);
  assert.equal(a.walls_m2, 31.6); // 35 - 1.9 - 1.5
  assert.equal(a.skirting_m, 13.1);
});

test('enrichMaterials keeps original fields', () => {
  const [m] = enrichMaterials([{ id: 'a', name: 'Väggfärg', net_quantity: 5, unit: 'l', category: 'färg', waste_percent: 10, package_size: 10 }]);
  assert.equal(m.name, 'Väggfärg');
  assert.equal(m.packages, 1);
});
