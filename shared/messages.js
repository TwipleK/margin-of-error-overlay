// @ts-check
/**
 * Message types exchanged between the popup, the background and the content
 * scripts. Every chrome.runtime / chrome.tabs message is `{ type, ...payload }`.
 */
(function (root) {
  'use strict';

  const MESSAGES = Object.freeze({
    /** popup → content: counts of annotated values by strategy. */
    GET_STATUS: 'getStatus',
    /** background → content: start teach mode. Payload: { editRuleId? }. */
    START_TEACH: 'startTeach',
    /** popup → background: start the content scripts if needed, then teach mode. Payload: { tabId, editRuleId? }. */
    TEACH: 'teach',
    /** popup or background → content: detect and annotate again. */
    RESCAN: 'rescan',
    /** popup → background: inject the content scripts into the active tab once, via activeTab. Payload: { tabId }. */
    SCAN_ONCE: 'scanOnce',
    /** content → background: show the number of annotated values on the toolbar icon. Payload: { count }. */
    SET_BADGE: 'setBadge',
    /** background → content: the site was switched off; remove everything. */
    DEACTIVATE: 'deactivate',
    /** content → background: browser facts a content script can't read itself (see background.js). */
    GET_ENVIRONMENT: 'getEnvironment',
  });

  const api = { MESSAGES };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.messages = api;
  }
})(globalThis);
