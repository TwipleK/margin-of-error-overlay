// @ts-check
/**
 * Statistics: confidence intervals and verdicts for any metric.
 *
 * Pure functions with no DOM access. In the browser this file is a classic
 * content script that attaches to `globalThis.MarginOverlay.stats`; in Node the
 * unit tests `require()` it.
 *
 * All values here are fractions (0.518 for 51.8%). Converting from and to the
 * way the page writes them is done by toFraction / fromFraction.
 */

/**
 * @typedef {'rate' | 'change'} ValueType
 *   rate: an "x out of n" proportion between 0 and 1 (win rate, first-blood rate).
 *   change: a signed difference around 0 (lolalytics deltas, WPA).
 */

/**
 * @typedef {'percent' | 'fraction'} Scale
 *   How the page writes values: percent (1.5 means 1.5%) or fraction (0.015 means 1.5%).
 */

/**
 * @typedef {object} Metric
 * @property {string} name  Shown in the tooltip, e.g. "Win rate" or "WPA".
 * @property {ValueType} valueType
 * @property {number | null} reference  The value to compare against, as a fraction (0.5 for 50%), or null for no comparison.
 * @property {Scale} scale
 */

/**
 * @typedef {object} Interval
 * @property {number} lower
 * @property {number} upper
 */

/**
 * @typedef {object} Analysis
 * @property {number} value  The point estimate, as a fraction.
 * @property {number} n  Sample size.
 * @property {ConfidenceLevel} confidence
 * @property {number} lower  Lower bound of the interval, as a fraction.
 * @property {number} upper  Upper bound of the interval, as a fraction.
 * @property {number} margin  Half the interval width: the headline "±". The Wilson interval is asymmetric, so this is an average.
 * @property {number | null} reference  Copied from the metric.
 * @property {Verdict | null} verdict  null when the metric has no reference.
 * @property {SampleWarning | null} sampleWarning
 */

/** @typedef {90 | 95 | 99} ConfidenceLevel */

/** @typedef {'above' | 'below' | 'inconclusive'} Verdict */

/** @typedef {'very-small' | 'small'} SampleWarning */

(function (root) {
  'use strict';

  /** @type {Record<ConfidenceLevel, number>} */
  const Z_BY_CONFIDENCE = { 90: 1.645, 95: 1.96, 99: 2.576 };

  /**
   * The change interval treats the value as a shift of a win rate away from 50%.
   * Clamping keeps p(1−p) away from 0 for extreme values.
   */
  const CHANGE_P_MIN = 0.01;
  const CHANGE_P_MAX = 0.99;

  /**
   * @param {number} level
   * @returns {number}  z for a two-sided interval.
   */
  function zForConfidence(level) {
    const z = Z_BY_CONFIDENCE[/** @type {ConfidenceLevel} */ (level)];
    if (z === undefined) throw new RangeError(`Unsupported confidence level: ${level}`);
    return z;
  }

  /**
   * Explains why a value / sample size pair can't be analysed, or null if it can.
   * @param {number} value  As a fraction.
   * @param {number} n
   * @param {ValueType} valueType
   * @returns {string | null}
   */
  function invalidInputReason(value, n, valueType) {
    if (!Number.isFinite(value)) return 'value is not a number';
    if (!Number.isInteger(n)) return 'sample size is not a whole number';
    if (n < 1) return 'sample size is below 1';
    if (valueType === 'rate' && (value < 0 || value > 1)) return 'rate is outside 0–100%';
    if (valueType === 'change' && Math.abs(value) > 1) return 'change is larger than ±100%';
    return null;
  }

  /**
   * @param {number} value
   * @param {number} n
   * @param {ValueType} valueType
   */
  function assertValidInput(value, n, valueType) {
    const reason = invalidInputReason(value, n, valueType);
    if (reason) throw new RangeError(`Invalid input: ${reason} (value ${value}, n ${n})`);
  }

  /**
   * @param {number} x
   * @param {number} min
   * @param {number} max
   */
  function clamp(x, min, max) {
    return Math.min(max, Math.max(min, x));
  }

  /**
   * Wilson score interval for a proportion. Unlike the normal approximation it
   * stays inside [0, 1] and behaves at small n and at p near 0 or 1.
   * @param {number} p  Observed proportion, 0–1.
   * @param {number} n  Number of trials, a whole number ≥ 1.
   * @param {number} z
   * @returns {Interval}
   */
  function wilsonInterval(p, n, z) {
    assertValidInput(p, n, 'rate');
    const z2 = z * z;
    const denominator = 1 + z2 / n;
    const center = (p + z2 / (2 * n)) / denominator;
    const halfWidth = (z / denominator) * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
    // Clamping only removes floating-point dust at p = 0 or 1.
    return { lower: clamp(center - halfWidth, 0, 1), upper: clamp(center + halfWidth, 0, 1) };
  }

  /**
   * Interval for a change around 0 (a win-rate delta or WPA). Each game is
   * still a win or a loss, so the noise is that of a win rate at 50% + value.
   * @param {number} value  Observed change, as a fraction (0.028 for +2.8 points).
   * @param {number} n
   * @param {number} z
   * @returns {Interval}
   */
  function changeInterval(value, n, z) {
    assertValidInput(value, n, 'change');
    const p = clamp(0.5 + value, CHANGE_P_MIN, CHANGE_P_MAX);
    const halfWidth = z * Math.sqrt((p * (1 - p)) / n);
    return { lower: value - halfWidth, upper: value + halfWidth };
  }

  /**
   * @param {Interval} interval
   * @param {number | null} reference
   * @returns {Verdict | null}
   */
  function verdictFor(interval, reference) {
    if (reference === null) return null;
    if (interval.lower > reference) return 'above';
    if (interval.upper < reference) return 'below';
    return 'inconclusive';
  }

  /**
   * @param {number} n
   * @returns {SampleWarning | null}
   */
  function sampleWarningFor(n) {
    if (n < 30) return 'very-small';
    if (n < 100) return 'small';
    return null;
  }

  /**
   * Converts a value as the page writes it into a fraction.
   * @param {number} pageValue
   * @param {Scale} scale
   * @returns {number}
   */
  function toFraction(pageValue, scale) {
    return scale === 'percent' ? pageValue / 100 : pageValue;
  }

  /**
   * Converts a fraction back into the way the page writes values.
   * @param {number} fraction
   * @param {Scale} scale
   * @returns {number}
   */
  function fromFraction(fraction, scale) {
    return scale === 'percent' ? fraction * 100 : fraction;
  }

  /**
   * Everything the tooltip and peek badges need for one value.
   * @param {object} input
   * @param {number} input.value  As a fraction.
   * @param {number} input.n
   * @param {Metric} input.metric
   * @param {ConfidenceLevel} [input.confidence]  Defaults to 95.
   * @returns {Analysis}
   * @throws {RangeError} For nonsense input: see invalidInputReason.
   */
  function analyze({ value, n, metric, confidence = 95 }) {
    const z = zForConfidence(confidence);
    const interval = metric.valueType === 'rate' ? wilsonInterval(value, n, z) : changeInterval(value, n, z);
    return {
      value,
      n,
      confidence,
      lower: interval.lower,
      upper: interval.upper,
      margin: (interval.upper - interval.lower) / 2,
      reference: metric.reference,
      verdict: verdictFor(interval, metric.reference),
      sampleWarning: sampleWarningFor(n),
    };
  }

  const api = {
    analyze,
    wilsonInterval,
    changeInterval,
    verdictFor,
    sampleWarningFor,
    toFraction,
    fromFraction,
    zForConfidence,
    invalidInputReason,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.stats = api;
  }
})(globalThis);
