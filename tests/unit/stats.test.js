// @ts-check
const test = require('node:test');
const assert = require('node:assert/strict');
const stats = require('../../content/stats.js');

/** @typedef {import('../../content/stats.js')} StatsApi */

/**
 * @param {number} actual
 * @param {number} expected
 * @param {number} [tolerance]
 */
function near(actual, expected, tolerance = 5e-4) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${actual} to be within ${tolerance} of ${expected}`);
}

const WIN_RATE = { name: 'Win rate', valueType: /** @type {const} */ ('rate'), reference: 0.5, scale: /** @type {const} */ ('percent') };
const WPA = { name: 'WPA', valueType: /** @type {const} */ ('change'), reference: 0, scale: /** @type {const} */ ('percent') };
const FIRST_BLOOD = { name: 'First blood', valueType: /** @type {const} */ ('rate'), reference: null, scale: /** @type {const} */ ('percent') };

test('confidence levels map to the spec z values', () => {
  assert.equal(stats.zForConfidence(90), 1.645);
  assert.equal(stats.zForConfidence(95), 1.96);
  assert.equal(stats.zForConfidence(99), 2.576);
  assert.throws(() => stats.zForConfidence(80), RangeError);
});

test('Wilson interval matches known references', () => {
  const half = stats.wilsonInterval(0.5, 100, 1.96);
  near(half.lower, 0.4038);
  near(half.upper, 0.5962);

  // p = 0.518, n = 1024 (the tooltip example in the spec).
  const example = stats.wilsonInterval(0.518, 1024, 1.96);
  near(example.lower, 0.4874);
  near(example.upper, 0.5485);
});

test('Wilson interval at the edges stays inside 0–1', () => {
  const zero = stats.wilsonInterval(0, 10, 1.96);
  assert.equal(zero.lower, 0);
  near(zero.upper, 1.96 ** 2 / (10 + 1.96 ** 2)); // ≈ 0.2775

  const one = stats.wilsonInterval(1, 10, 1.96);
  near(one.lower, 10 / (10 + 1.96 ** 2)); // ≈ 0.7225
  assert.equal(one.upper, 1);

  const single = stats.wilsonInterval(1, 1, 1.96);
  near(single.lower, 1 / (1 + 1.96 ** 2)); // ≈ 0.2065
  assert.equal(single.upper, 1);
});

test('higher confidence gives a wider interval', () => {
  const widths = [90, 95, 99].map((level) => {
    const result = stats.analyze({ value: 0.53, n: 400, metric: WIN_RATE, confidence: /** @type {90|95|99} */ (level) });
    return result.upper - result.lower;
  });
  assert.ok(widths[0] < widths[1] && widths[1] < widths[2]);
});

test('change interval: WPA +2.80 over 1,500 games (spec example)', () => {
  const result = stats.analyze({ value: 0.028, n: 1500, metric: WPA });
  near(result.margin, 0.0253);
  near(result.lower, 0.0027);
  near(result.upper, 0.0533);
  assert.equal(result.verdict, 'above');
});

test('change interval: +0.8 over 640 games is inconclusive against 0', () => {
  const result = stats.analyze({ value: 0.008, n: 640, metric: WPA });
  near(result.margin, 0.0387);
  near(result.lower, -0.0307);
  near(result.upper, 0.0467);
  assert.equal(result.verdict, 'inconclusive');
});

test('change interval clamps p for extreme values', () => {
  const interval = stats.changeInterval(0.6, 100, 1.96);
  // p = 0.5 + 0.6 is clamped to 0.99.
  near(interval.upper - 0.6, 1.96 * Math.sqrt((0.99 * 0.01) / 100), 1e-9);
});

test('verdicts against 50%', () => {
  assert.equal(stats.analyze({ value: 0.56, n: 2000, metric: WIN_RATE }).verdict, 'above');
  assert.equal(stats.analyze({ value: 0.44, n: 2000, metric: WIN_RATE }).verdict, 'below');
  assert.equal(stats.analyze({ value: 0.518, n: 1024, metric: WIN_RATE }).verdict, 'inconclusive');
});

test('verdicts against a custom reference', () => {
  const metric = { ...WIN_RATE, reference: 0.52 };
  assert.equal(stats.analyze({ value: 0.56, n: 2000, metric }).verdict, 'above');
  assert.equal(stats.analyze({ value: 0.5, n: 20000, metric }).verdict, 'below');
  assert.equal(stats.analyze({ value: 0.53, n: 500, metric }).verdict, 'inconclusive');
});

test('no reference means no verdict', () => {
  const result = stats.analyze({ value: 0.12, n: 800, metric: FIRST_BLOOD });
  assert.equal(result.verdict, null);
  assert.equal(result.reference, null);
  assert.ok(result.margin > 0);
});

test('the headline ± is half the asymmetric Wilson interval', () => {
  const result = stats.analyze({ value: 0.05, n: 60, metric: FIRST_BLOOD });
  near(result.margin, (result.upper - result.lower) / 2, 1e-12);
  assert.ok(result.value - result.lower < result.upper - result.value, 'interval should lean towards 50%');
});

test('percent and fraction scales give the same result', () => {
  assert.equal(stats.toFraction(1.5, 'percent'), 0.015);
  assert.equal(stats.toFraction(0.015, 'fraction'), 0.015);
  near(stats.fromFraction(0.015, 'percent'), 1.5, 1e-12);
  assert.equal(stats.fromFraction(0.015, 'fraction'), 0.015);

  const fromPercentPage = stats.analyze({ value: stats.toFraction(51.8, 'percent'), n: 1024, metric: WIN_RATE });
  const fromFractionPage = stats.analyze({
    value: stats.toFraction(0.518, 'fraction'),
    n: 1024,
    metric: { ...WIN_RATE, scale: 'fraction' },
  });
  near(fromPercentPage.lower, fromFractionPage.lower, 1e-12);
  near(fromPercentPage.upper, fromFractionPage.upper, 1e-12);
});

test('games needed for ±1 point (spec example: ~9,600)', () => {
  const result = stats.analyze({ value: 0.518, n: 1024, metric: WIN_RATE });
  assert.deepEqual(result.gamesNeeded, { target: 0.01, n: 9592 });
  assert.equal(stats.roundToSignificant(9592, 2), 9600);
});

test('games needed is omitted once the margin is below the target', () => {
  const result = stats.analyze({ value: 0.518, n: 20000, metric: WIN_RATE });
  assert.ok(result.margin < 0.01);
  assert.equal(result.gamesNeeded, null);
});

test('small change metrics aim for ±0.5 instead of ±1', () => {
  assert.equal(stats.marginTargetFor('change', [0.008, -0.012, 0.019]), 0.005);
  assert.equal(stats.marginTargetFor('change', [0.008, 0.028]), 0.01);
  assert.equal(stats.marginTargetFor('rate', [0.008, 0.012]), 0.01);
  assert.equal(stats.marginTargetFor('change', []), 0.01);

  const result = stats.analyze({ value: 0.008, n: 640, metric: WPA, marginTarget: 0.005 });
  assert.equal(result.gamesNeeded?.target, 0.005);
  // p = 0.508: 1.96² · 0.508 · 0.492 / 0.005² = 38,406.2
  assert.equal(result.gamesNeeded?.n, 38407);
});

test('rounding to significant figures', () => {
  assert.equal(stats.roundToSignificant(38407, 2), 38000);
  assert.equal(stats.roundToSignificant(951, 2), 950);
  assert.equal(stats.roundToSignificant(0.012345, 2), 0.012);
  assert.equal(stats.roundToSignificant(0, 2), 0);
});

test('sample size warnings', () => {
  assert.equal(stats.sampleWarningFor(1), 'very-small');
  assert.equal(stats.sampleWarningFor(29), 'very-small');
  assert.equal(stats.sampleWarningFor(30), 'small');
  assert.equal(stats.sampleWarningFor(99), 'small');
  assert.equal(stats.sampleWarningFor(100), null);
});

test('nonsense input is rejected', () => {
  assert.throws(() => stats.analyze({ value: -0.1, n: 100, metric: WIN_RATE }), RangeError);
  assert.throws(() => stats.analyze({ value: 1.1, n: 100, metric: WIN_RATE }), RangeError);
  assert.throws(() => stats.analyze({ value: 0.5, n: 0, metric: WIN_RATE }), RangeError);
  assert.throws(() => stats.analyze({ value: 0.5, n: 12.5, metric: WIN_RATE }), RangeError);
  assert.throws(() => stats.analyze({ value: Number.NaN, n: 100, metric: WIN_RATE }), RangeError);
  assert.throws(() => stats.analyze({ value: 1.5, n: 100, metric: WPA }), RangeError);

  assert.equal(stats.invalidInputReason(0.5, 100, 'rate'), null);
  assert.equal(stats.invalidInputReason(-0.03, 100, 'change'), null);
  assert.match(String(stats.invalidInputReason(1.2, 100, 'rate')), /outside/);
  assert.match(String(stats.invalidInputReason(0.5, 2.5, 'rate')), /whole number/);
});

test('nothing assumes 50% or "win rate"', () => {
  // A rate metric with reference 0.1 must compare against 0.1, never 0.5.
  const metric = { name: 'First blood', valueType: /** @type {const} */ ('rate'), reference: 0.1, scale: /** @type {const} */ ('percent') };
  assert.equal(stats.analyze({ value: 0.3, n: 500, metric }).verdict, 'above');
  assert.equal(stats.analyze({ value: 0.3, n: 500, metric }).reference, 0.1);
});
