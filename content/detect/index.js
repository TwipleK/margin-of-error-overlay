// @ts-check
/**
 * Runs the detection strategies in priority order and keeps the first claim on
 * each value: taught rules (milestone 5), then tables, then label/value
 * proximity (milestone 4).
 */

/**
 * @typedef {'rule' | 'table' | 'proximity'} Strategy
 */

/**
 * @typedef {'ok' | 'weak' | 'lowconf'} Tier
 *   ok: confidence ≥ 0.85. weak: 0.7–0.85 (also annotated). lowconf: 0.4–0.7 (only with the debug setting).
 */

/**
 * A detected value and its game count, before any statistics.
 * @typedef {object} Candidate
 * @property {Strategy} strategy
 * @property {Element} valueElement  Innermost element containing the value; it gets the data-moe attributes.
 * @property {TextPosition} position  The value's exact characters.
 * @property {NumberToken} token  The value as parsed from the page.
 * @property {number} n  Game count.
 * @property {boolean} nApproximate  The site rounded the count ("1.5K").
 * @property {Element} sampleElement
 * @property {Element} container  The table, card or list the pair was found in; a change inside it re-scans all of it.
 * @property {Metric} metric
 * @property {number} confidence  0–1.
 * @property {string} lang  Language the page writes these numbers in.
 */

(function (root) {
  'use strict';

  const ANNOTATE_CONFIDENCE = 0.7;
  const LOW_CONFIDENCE_FLOOR = 0.4;
  const OK_CONFIDENCE = 0.85;

  /**
   * @param {number} confidence
   * @returns {Tier}
   */
  function tierOf(confidence) {
    if (confidence >= OK_CONFIDENCE) return 'ok';
    if (confidence >= ANNOTATE_CONFIDENCE) return 'weak';
    return 'lowconf';
  }

  /**
   * Finds every value worth annotating inside the scope.
   * @param {Element} scope  document.body for a full scan, or a changed part of the page.
   * @param {{ settings: Settings, rules?: Rule[] }} options  rules: the taught rules for this page.
   * @returns {Candidate[]}
   */
  function detectCandidates(scope, options) {
    const minimum = options.settings.showLowConfidence ? LOW_CONFIDENCE_FLOOR : ANNOTATE_CONFIDENCE;
    /** @type {Set<Element>} */
    const claimed = new Set();
    /** @type {Candidate[]} */
    const results = [];

    const strategies = [MarginOverlay.taught.findCandidates, MarginOverlay.tables.findCandidates, MarginOverlay.proximity.findCandidates];
    for (const findCandidates of strategies) {
      for (const candidate of findCandidates(scope, options)) {
        if (candidate.confidence < minimum || claimed.has(candidate.valueElement)) continue;
        claimed.add(candidate.valueElement);
        results.push(candidate);
      }
    }
    return results;
  }

  const api = { detectCandidates, tierOf };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.detect = api;
  }
})(globalThis);
