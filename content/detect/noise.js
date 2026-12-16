// @ts-check
/**
 * The noise filter: places where a percentage is never a stat, whatever the
 * headers say. Taught rules skip this filter, because the user picked the value.
 */
(function (root) {
  'use strict';

  /** Form fields, editors, code, progress bars and our own overlay. */
  const EXCLUDED_CONTAINERS = [
    'input',
    'textarea',
    'select',
    '[contenteditable]:not([contenteditable="false"])',
    'code',
    'pre',
    'progress',
    'meter',
    '[role="progressbar"]',
    '[role="meter"]',
    '[role="slider"]',
    'margin-of-error-overlay',
  ].join(', ');

  /**
   * @param {Element} element
   * @returns {boolean}  True if the element sits inside a form field, editor, code block, progress bar or our UI.
   */
  function isExcludedElement(element) {
    return element.closest(EXCLUDED_CONTAINERS) !== null;
  }

  /**
   * @param {...string} texts  The value's own text and any label that describes it.
   * @returns {boolean}  True if any of them mentions a discount, battery, progress, CPU, weather, …
   */
  function mentionsNoise(...texts) {
    return texts.some((text) => MarginOverlay.keywords.containsNoise(text));
  }

  const api = { isExcludedElement, mentionsNoise };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.noise = api;
  }
})(globalThis);
