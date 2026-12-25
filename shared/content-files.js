// @ts-check
/**
 * The content scripts in load order. Each attaches itself to
 * globalThis.MarginOverlay; main.js, last, starts them.
 *
 * Used by the background to inject them, and by the browser tests.
 */
(function (root) {
  'use strict';

  const CONTENT_FILES = [
    'content/namespace.js',
    'shared/messages.js',
    'shared/i18n.js',
    'shared/settings.js',
    'shared/keywords.js',
    'shared/rules.js',
    'content/parse.js',
    'content/stats.js',
    'content/format.js',
    'content/detect/text.js',
    'content/detect/noise.js',
    'content/detect/taught.js',
    'content/detect/tables.js',
    'content/detect/proximity.js',
    'content/detect/index.js',
    'content/overlay.js',
    'content/tooltip.js',
    'content/annotate.js',
    'content/peek.js',
    'content/teach.js',
    'content/main.js',
  ];

  const api = { CONTENT_FILES };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.contentFiles = api;
  }
})(globalThis);
