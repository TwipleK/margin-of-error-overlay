// @ts-check
/**
 * Small pure helpers for "per site" activation, shared by the background and
 * the popup. "A site" is a scheme + host name: https://u.gg and
 * https://www.u.gg are switched on separately.
 */
(function (root) {
  'use strict';

  const REGISTRATION_PREFIX = 'moe-';
  const BADGE_MAX = 999;

  /**
   * The host permission pattern for the page's site, or null where extensions
   * can't run (browser pages, files, extension pages).
   * Match patterns have no port, so every port of a host counts as one site.
   * @param {string | undefined} url
   * @returns {string | null}  e.g. "https://lolalytics.com/*"
   */
  function sitePatternFor(url) {
    if (!url) return null;
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    return `${parsed.protocol}//${parsed.hostname}/*`;
  }

  /**
   * @param {string} pattern  e.g. "https://u.gg/*"
   * @returns {string}  e.g. "u.gg"
   */
  function hostOfPattern(pattern) {
    return pattern.replace(/^[a-z]+:\/\//, '').replace(/\/\*$/, '');
  }

  /**
   * Content script registration id for a site. Ids must not start with "_".
   * @param {string} pattern
   * @returns {string}
   */
  function registrationIdFor(pattern) {
    return REGISTRATION_PREFIX + pattern;
  }

  /**
   * @param {string} id
   * @returns {boolean}
   */
  function isOurRegistration(id) {
    return id.startsWith(REGISTRATION_PREFIX);
  }

  /**
   * True for patterns that name one site. The optional "*://*\/*" grant (or any
   * wildcard host) isn't a site and gets no registration of its own.
   * @param {string} pattern
   * @returns {boolean}
   */
  function isSitePattern(pattern) {
    return /^https?:\/\/[^*/]+\/\*$/.test(pattern);
  }

  /**
   * Toolbar badge text for a number of annotated values.
   * @param {number} count
   * @returns {string}  "" hides the badge.
   */
  function badgeText(count) {
    if (!Number.isFinite(count) || count <= 0) return '';
    return count > BADGE_MAX ? `${BADGE_MAX}+` : String(Math.floor(count));
  }

  const api = { sitePatternFor, hostOfPattern, registrationIdFor, isOurRegistration, isSitePattern, badgeText };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.sites = api;
  }
})(globalThis);
