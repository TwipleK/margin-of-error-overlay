// @ts-check
const test = require('node:test');
const assert = require('node:assert/strict');
const parse = require('../../content/parse.js');

const THIN = '\u2009';
const NARROW_NBSP = '\u202F';
const NBSP = '\u00A0';
const MINUS = '\u2212';

/**
 * Checks value and kind of the only number in the text.
 * @param {string} text
 * @param {number} value
 * @param {string} kind
 * @param {{ lang?: string }} [options]
 */
function expectSingle(text, value, kind, options) {
  const tokens = parse.findNumbers(text, options);
  assert.equal(tokens.length, 1, `expected one number in ${JSON.stringify(text)}, got ${JSON.stringify(tokens)}`);
  assert.equal(tokens[0].kind, kind, `kind of ${JSON.stringify(text)}`);
  assert.ok(Math.abs(tokens[0].value - value) < 1e-9, `value of ${JSON.stringify(text)}: ${tokens[0].value} ≠ ${value}`);
}

test('percentages in every listed format', () => {
  expectSingle('51.2%', 51.2, 'percent');
  expectSingle('51,2 %', 51.2, 'percent');
  expectSingle('51.2 %', 51.2, 'percent');
  expectSingle(`51,2${NARROW_NBSP}%`, 51.2, 'percent');
  expectSingle(`51,2${NBSP}%`, 51.2, 'percent');
  expectSingle('51%', 51, 'percent');
  expectSingle('+2.1%', 2.1, 'delta');
  expectSingle('-2.1%', -2.1, 'delta');
  expectSingle(`${MINUS}2.1%`, -2.1, 'delta');
});

test('a percentage separator is always decimal, whatever the language', () => {
  expectSingle('51.234%', 51.234, 'percent', { lang: 'de' });
  expectSingle('51,234 %', 51.234, 'percent', { lang: 'en' });
  assert.equal(parse.parsePercent('12.345%')?.value, 12.345);
});

test('counts in every listed format', () => {
  /** @type {Array<[string, number, boolean]>} */
  const cases = [
    ['1234', 1234, false],
    ['1,234', 1234, false],
    ['1.234', 1234, false],
    [`1${THIN}234`, 1234, false],
    [`1${NARROW_NBSP}234`, 1234, false],
    [`1${NBSP}234`, 1234, false],
    ['1,234,567', 1234567, false],
    ['1.234.567', 1234567, false],
    ['1.2k', 1200, true],
    ['1,2k', 1200, true],
    ['12K', 12000, true],
    ['1.1M', 1100000, true],
    ['1,2 Tsd.', 1200, true],
    ['1,2 Mio.', 1200000, true],
    ['1.5K', 1500, true],
  ];
  for (const [text, value, approximate] of cases) {
    const token = parse.parseCount(text);
    assert.ok(token, `no count found in ${JSON.stringify(text)}`);
    assert.equal(token.value, value, `value of ${JSON.stringify(text)}`);
    assert.equal(token.kind, 'count');
    assert.equal(token.approximate, approximate, `approximate flag of ${JSON.stringify(text)}`);
    assert.equal(token.raw, text, `raw text of ${JSON.stringify(text)}`);
  }
});

test('three digits after a single separator mean thousands for counts, in any language', () => {
  assert.equal(parse.parseCount('1.234', { lang: 'en' })?.value, 1234);
  assert.equal(parse.parseCount('1,234', { lang: 'de' })?.value, 1234);
  assert.equal(parse.parseCount('12.345 Spiele', { lang: 'de' })?.value, 12345);
});

test('a count must be a whole number', () => {
  assert.equal(parse.parseCount('12.5'), null);
  assert.equal(parse.parseCount('+3'), null);
  assert.equal(parse.parseCount('51%'), null);
  assert.equal(parse.parseCount('51% · 1,024 games')?.value, 1024);
});

test('page language decides an ambiguous separator in free text', () => {
  // German: "," is the decimal separator, "." groups thousands.
  expectSingle('1,234', 1.234, 'number', { lang: 'de' });
  expectSingle('1.234', 1234, 'count', { lang: 'de' });
  expectSingle('12.345 Spiele', 12345, 'count', { lang: 'de-AT' });
  // English: the other way round.
  expectSingle('1,234', 1234, 'count', { lang: 'en' });
  expectSingle('1.234', 1.234, 'number', { lang: 'en-US' });
  // Unknown language: three digits means thousands.
  expectSingle('1,234', 1234, 'count');
  expectSingle('1.234', 1234, 'count');
});

test('both separators: the last one is decimal', () => {
  expectSingle('1,234.5', 1234.5, 'number');
  expectSingle('1.234,5', 1234.5, 'number');
  expectSingle(`1${NARROW_NBSP}234,5`, 1234.5, 'number');
});

test('plain decimals are kind "number"', () => {
  expectSingle('1.5', 1.5, 'number');
  expectSingle('+1.2', 1.2, 'number');
  expectSingle('-0.4', -0.4, 'number');
  expectSingle(`${MINUS}0.4`, -0.4, 'number');
  expectSingle('0,8', 0.8, 'number');
  expectSingle('+2.80', 2.8, 'number');

  const signed = parse.parseMetricValue(`${MINUS}2.09`);
  assert.equal(signed?.signed, true);
  assert.equal(signed?.decimals, 2);
});

test('start and end point at the exact characters', () => {
  const text = 'Win Rate 51.2% · Games 123,456';
  const [percent, count] = parse.findNumbers(text);
  assert.equal(text.slice(percent.start, percent.end), '51.2%');
  assert.equal(text.slice(count.start, count.end), '123,456');
  assert.equal(count.value, 123456);
  assert.equal(count.kind, 'count');
});

test('numbers glued to words, versions or scores are ignored', () => {
  assert.deepEqual(parse.findNumbers('v1.2.3'), []);
  assert.deepEqual(
    parse.findNumbers('Score 10-5').map((t) => t.raw),
    ['10']
  );
  assert.deepEqual(parse.findNumbers('x2 2nd'), []);
  assert.equal(parse.parsePercent('±3.1%')?.value, 3.1);
  assert.equal(parse.parsePercent('±3.1%')?.signed, false);
});

test('ranges with dashes do not turn into negative numbers', () => {
  const tokens = parse.findNumbers('48.7 – 54.9%');
  assert.deepEqual(
    tokens.map((t) => [t.raw, t.value]),
    [
      ['48.7', 48.7],
      ['54.9%', 54.9],
    ]
  );
  assert.deepEqual(
    parse.findNumbers('48.7–54.9%').map((t) => t.value),
    [48.7, 54.9]
  );
});

test('parseMetricValue skips rounded counts but accepts any value', () => {
  assert.equal(parse.parseMetricValue('51.2%')?.kind, 'percent');
  assert.equal(parse.parseMetricValue('+0.8')?.kind, 'number');
  assert.equal(parse.parseMetricValue('0.015')?.decimals, 3);
  assert.equal(parse.parseMetricValue('1.5K'), null);
});

test('a leading zero group is always a decimal', () => {
  expectSingle('0.015', 0.015, 'number');
  expectSingle('0,512', 0.512, 'number', { lang: 'en' });
  assert.equal(parse.parseCount('0.015'), null);
});

test('decimal separator from the page language', () => {
  assert.equal(parse.decimalSeparatorFor('de'), ',');
  assert.equal(parse.decimalSeparatorFor('en'), '.');
  assert.equal(parse.decimalSeparatorFor(''), '');
  assert.equal(parse.decimalSeparatorFor(undefined), '');
  assert.equal(parse.decimalSeparatorFor('not a language!'), '');
});

test('rates without a leading zero or a percent sign', () => {
  assert.equal(parse.parsePlainRate('.583', { lang: 'en' })?.value, 0.583);
  assert.equal(parse.parsePlainRate('52.70 +1.38', { lang: 'en' })?.value, 52.7);
  assert.equal(parse.parsePlainRate('−1.4', { lang: 'en' })?.value, -1.4);
  assert.equal(parse.parsePlainRate('1,234', { lang: 'en' }), null);
  assert.equal(parse.findNumbers('v1.583 a.583').length, 0);
});

test('win–loss records', () => {
  assert.deepEqual(parse.parseRecord('229W · 141L'), { wins: 229, losses: 141, ties: 0 });
  assert.deepEqual(parse.parseRecord('1,229 wins, 1,141 losses'), { wins: 1229, losses: 1141, ties: 0 });
  assert.deepEqual(parse.parseRecord('12S 8N', { lang: 'de' }), { wins: 12, losses: 8, ties: 0 });
  assert.equal(parse.parseRecord('50 swings 3 lanes'), null);
  assert.deepEqual(parse.parseScore('6890 - 5977 - 309'), { wins: 6890, losses: 5977, ties: 309 });
  assert.equal(parse.parseScore('won 3 - 2'), null);
});
