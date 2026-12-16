// @ts-check
/**
 * Creates the namespace every content script attaches to: globalThis.MarginOverlay.
 *
 * Content scripts run in an isolated world, so this object is invisible to the
 * page's own JavaScript. This file is injected first; the others add to it.
 */
(function () {
  'use strict';
  const g = /** @type {any} */ (globalThis);
  g.MarginOverlay = g.MarginOverlay || {};
})();
