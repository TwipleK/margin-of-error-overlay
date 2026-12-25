// @ts-check
/**
 * Number formatting for the tooltip and badges, in the page's own language
 * (a German page gets "51,8 %", an English one "51.8%").
 *
 * Pure functions with no DOM access, so the Node unit tests can require() them.
 */
/**
 * How the page wrote the value, so we can write numbers back the same way.
 * @typedef {object} Notation
 * @property {string} lang  BCP 47 tag of the page, e.g. "de" or "en-US".
 * @property {boolean} percent  The page writes a "%" after the value.
 * @property {boolean} signed  The value is a change around 0; show "+" for positive numbers.
 * @property {number} decimals  Decimals for the margin and bounds (see displayDecimals).
 */

(function (root) {
  'use strict';

  const TYPOGRAPHIC_MINUS = '\u2212';

  /** @type {Map<string, Intl.NumberFormat>} */
  const formatterCache = new Map();

  /**
   * @param {string} lang
   * @param {Intl.NumberFormatOptions} options
   * @returns {Intl.NumberFormat}
   */
  function formatter(lang, options) {
    const key = `${lang}|${JSON.stringify(options)}`;
    let result = formatterCache.get(key);
    if (!result) {
      try {
        result = new Intl.NumberFormat(lang || undefined, options);
      } catch {
        result = new Intl.NumberFormat('en', options); // Pages often have invalid lang attributes.
      }
      formatterCache.set(key, result);
    }
    return result;
  }

  /**
   * Decimals for margins and bounds: like the page, but at least 1 so "±3%" doesn't
   * hide a 2.6, and at most 2 so it doesn't pretend more precision than there is.
   * Values written as fractions (0.512) need more.
   * @param {'percent' | 'fraction'} scale
   * @param {number} pageDecimals  Decimals of the value as the page wrote it.
   * @param {'auto' | 0 | 1 | 2} [wanted]  The user's own choice, in percentage points.
   * @returns {number}
   */
  function displayDecimals(scale, pageDecimals, wanted = 'auto') {
    if (wanted !== 'auto') return scale === 'percent' ? wanted : wanted + 2;
    return scale === 'percent' ? Math.min(2, Math.max(1, pageDecimals)) : Math.min(4, Math.max(2, pageDecimals));
  }

  /**
   * @param {number} pageValue  The number as the page writes it (51.8 for "51.8%").
   * @param {Notation} notation
   * @param {{ forceSign?: boolean }} [options]
   * @returns {string}
   */
  function formatNumber(pageValue, notation, options = {}) {
    const { lang, percent, decimals } = notation;
    const signDisplay = options.forceSign ? 'exceptZero' : 'auto';
    const text = percent
      ? formatter(lang, { style: 'percent', minimumFractionDigits: decimals, maximumFractionDigits: decimals, signDisplay }).format(pageValue / 100)
      : formatter(lang, { minimumFractionDigits: decimals, maximumFractionDigits: decimals, signDisplay }).format(pageValue);
    return text.replace(/-/g, TYPOGRAPHIC_MINUS);
  }

  /**
   * The headline "±3.1%". A tiny margin gets more decimals rather than "±0.0%",
   * which would claim there is no error at all.
   * @param {number} pageMargin
   * @param {Notation} notation
   * @returns {string}
   */
  function formatMargin(pageMargin, notation) {
    let { decimals } = notation;
    while (decimals < 4 && Math.round(pageMargin * 10 ** decimals) === 0) decimals++;
    return '±' + formatNumber(pageMargin, { ...notation, decimals });
  }

  /**
   * A point on the interval (bound or value). Changes always show their sign.
   * @param {number} pageValue
   * @param {Notation} notation
   * @returns {string}
   */
  function formatPoint(pageValue, notation) {
    return formatNumber(pageValue, notation, { forceSign: notation.signed });
  }

  /**
   * The reference in the verdict and on the bar: "50%", "0", "52.5%".
   * @param {number} pageReference
   * @param {Notation} notation
   * @returns {string}
   */
  function formatReference(pageReference, notation) {
    // Its own decimals: "above 53%" would be wrong for 52.5%. Rounding first removes noise such as 52.500000001.
    const decimals = String(Number(pageReference.toFixed(4))).split('.')[1]?.length ?? 0;
    return formatNumber(pageReference, { ...notation, decimals });
  }

  /**
   * "1,024 games" style counts; "≈1,500" when the site rounded it ("1.5K").
   * @param {number} n
   * @param {{ lang: string, approximate: boolean }} options
   * @returns {string}
   */
  function formatCount(n, options) {
    return (options.approximate ? '≈' : '') + formatter(options.lang, { maximumFractionDigits: 0 }).format(n);
  }

  const api = { displayDecimals, formatMargin, formatPoint, formatReference, formatCount };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.format = api;
  }
})(globalThis);
