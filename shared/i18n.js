// @ts-check
/**
 * The extension's own texts, in the browser's language (English or German).
 *
 * The texts live in _locales/<language>/messages.json, where the browser and
 * the stores expect them. Numbers in tooltips follow the page's language
 * instead, see content/format.js.
 */
(function (root) {
  'use strict';

  /** English texts for the Node tests, which have no chrome.i18n. @type {Record<string, { message: string }> | null} */
  let fallback = null;

  /**
   * @param {string} key  A key from _locales/en/messages.json.
   * @param {...(string | number)} values  What "$1", "$2", … stand for.
   * @returns {string}
   */
  function t(key, ...values) {
    const texts = values.map(String);
    if (fallback) return (fallback[key]?.message ?? key).replace(/\$(\d)/g, (_, digit) => texts[Number(digit) - 1] ?? '');
    try {
      return chrome.i18n.getMessage(key, texts) || key;
    } catch {
      return key; // the extension was reloaded under this page
    }
  }

  /**
   * A text with a number in it: `${key}One` for exactly one, else `${key}Many` with the number as "$1".
   * @param {string} key
   * @param {number} count
   * @returns {string}
   */
  function plural(key, count) {
    return count === 1 ? t(`${key}One`) : t(`${key}Many`, count);
  }

  /**
   * Fills an extension page with texts: data-i18n sets the text, data-i18n-label the aria-label.
   * @param {Document} page
   */
  function translatePage(page) {
    page.documentElement.lang = chrome.i18n.getUILanguage().startsWith('de') ? 'de' : 'en';
    for (const element of page.querySelectorAll('[data-i18n]')) element.textContent = t(element.getAttribute('data-i18n') ?? '');
    for (const element of page.querySelectorAll('[data-i18n-label]')) element.setAttribute('aria-label', t(element.getAttribute('data-i18n-label') ?? ''));
  }

  const api = { t, plural, translatePage };

  if (typeof module !== 'undefined' && module.exports) {
    fallback = require('../_locales/en/messages.json');
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.i18n = api;
  }
})(globalThis);
