// @ts-check
const test = require('node:test');
const assert = require('node:assert/strict');
const format = require('../../content/format.js');

const NBSP = '\u00A0';
const MINUS = '\u2212';

/** @param {{ lang?: string, percent?: boolean, signed?: boolean, decimals?: number }} overrides */
function notation(overrides) {
  return { lang: 'en', percent: true, signed: false, decimals: 1, ...overrides };
}

test('margins in English and German', () => {
  assert.equal(format.formatMargin(3.05, notation({})), '±3.1%');
  assert.equal(format.formatMargin(3.05, notation({ lang: 'de' })), `±3,1${NBSP}%`);
  assert.equal(format.formatMargin(3.87, notation({ percent: false, signed: true })), '±3.9');
});

test('points on the interval show signs for changes, with a typographic minus', () => {
  assert.equal(format.formatPoint(48.74, notation({})), '48.7%');
  assert.equal(format.formatPoint(-3.07, notation({ percent: false, signed: true })), `${MINUS}3.1`);
  assert.equal(format.formatPoint(4.67, notation({ percent: false, signed: true })), '+4.7');
  assert.equal(format.formatPoint(2.53, notation({ percent: true, signed: true, decimals: 2 })), '+2.53%');
});

test('references drop decimals when they are whole numbers', () => {
  assert.equal(format.formatReference(50, notation({})), '50%');
  assert.equal(format.formatReference(0, notation({ percent: false, signed: true })), '0');
  assert.equal(format.formatReference(52.5, notation({})), '52.5%');
  assert.equal(format.formatReference(52.5, notation({ decimals: 0 })), '52.5%', 'never rounded to 53%');
  assert.equal(format.formatReference(50, notation({ lang: 'de' })), `50${NBSP}%`);
});

test('counts', () => {
  assert.equal(format.formatCount(1024, { lang: 'en', approximate: false }), '1,024');
  assert.equal(format.formatCount(12345, { lang: 'de', approximate: false }), '12.345');
  assert.equal(format.formatCount(1500, { lang: 'en', approximate: true }), '≈1,500');
});

test('display decimals follow the page within sensible limits', () => {
  assert.equal(format.displayDecimals('percent', 0), 1);
  assert.equal(format.displayDecimals('percent', 1), 1);
  assert.equal(format.displayDecimals('percent', 2), 2);
  assert.equal(format.displayDecimals('percent', 3), 2);
  assert.equal(format.displayDecimals('fraction', 3), 3);
  assert.equal(format.displayDecimals('fraction', 1), 2);
});

test('an invalid page language falls back to English', () => {
  assert.equal(format.formatMargin(3.05, notation({ lang: 'not a language!' })), '±3.1%');
});

test('the wanted number of decimals wins, and a tiny margin is never shown as zero', () => {
  assert.equal(format.displayDecimals('percent', 2, 0), 0);
  assert.equal(format.displayDecimals('fraction', 3, 1), 3, 'one decimal of a percent');
  const notation = { lang: 'en', decimals: 1, percent: true, signed: false };
  assert.equal(format.formatMargin(0.04, notation), '±0.04%');
  assert.equal(format.formatMargin(0.06, notation), '±0.1%');
});
