import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validPersonalNumber, formatPersonalNumber, validOrgNumber, validPropertyId } from '../../public/shared/validate.js';

test('personnummer with Luhn check, 10 or 12 digits', () => {
  assert.ok(validPersonalNumber('811218-9876'));
  assert.ok(validPersonalNumber('19811218-9876'));
  assert.ok(validPersonalNumber('198112189876'));
  assert.ok(!validPersonalNumber('811218-9877'));
  assert.ok(!validPersonalNumber('811318-9876'));
  assert.ok(!validPersonalNumber('123'));
});

test('format personnummer to 12 digits', () => {
  assert.equal(formatPersonalNumber('811218-9876'), '19811218-9876');
  assert.equal(formatPersonalNumber('198112189876'), '19811218-9876');
});

test('organisationsnummer', () => {
  assert.ok(validOrgNumber('556036-0793'));
  assert.ok(!validOrgNumber('556036-0794'));
  assert.ok(!validOrgNumber('811218-9876')); // personnummer is not an org.nr
});

test('fastighetsbeteckning loose check', () => {
  assert.ok(validPropertyId('Uppsala Kåbo 1:23'));
  assert.ok(!validPropertyId('Storgatan 5'));
});

test('samordningsnummer (day + 60) is accepted', () => {
  assert.ok(validPersonalNumber('701063-2391'));
  assert.ok(!validPersonalNumber('701093-2391'));
});
