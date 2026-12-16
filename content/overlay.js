// @ts-check
/**
 * The overlay layer: one element appended to <html> with a closed Shadow DOM,
 * shared by the tooltip, peek badges and teach mode.
 *
 * Nothing we draw goes into the page's own DOM tree (frameworks like React
 * break when foreign nodes appear in their containers), and the closed shadow
 * root keeps page CSS and scripts out of our UI.
 */
(function (root) {
  'use strict';

  const HOST_TAG = 'margin-of-error-overlay';

  /** @type {HTMLElement | null} */
  let host = null;
  /** @type {ShadowRoot | null} */
  let shadow = null;

  /**
   * The shadow root everything is drawn into, created on first use.
   * @returns {ShadowRoot}
   */
  function overlayRoot() {
    if (shadow && host?.isConnected) return shadow;
    host = document.createElement(HOST_TAG);
    // `all: initial` first, so page rules for unknown elements can't move or hide the layer.
    host.style.cssText =
      'all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483646; pointer-events: none;';
    shadow = host.attachShadow({ mode: 'closed' });
    document.documentElement.append(host);
    return shadow;
  }

  /**
   * Adds a stylesheet to the overlay once per id.
   * @param {string} id
   * @param {string} css
   */
  function addOverlayStyle(id, css) {
    const target = overlayRoot();
    if (target.getElementById(id)) return;
    const style = document.createElement('style');
    style.id = id;
    style.textContent = css;
    target.append(style);
  }

  /** Removes the overlay and everything in it. */
  function removeOverlay() {
    host?.remove();
    host = null;
    shadow = null;
  }

  /**
   * True when the event happened inside our overlay (the teach banner), so
   * page-level listeners should leave it alone.
   * @param {Event} event
   * @returns {boolean}
   */
  function isOverlayEvent(event) {
    return host !== null && event.composedPath().includes(host);
  }

  /**
   * True for our overlay host, whose changes (tooltips, badges) must not trigger re-scans.
   * @param {Element} element
   * @returns {boolean}
   */
  function isOverlayElement(element) {
    return element.localName === HOST_TAG;
  }

  const api = { overlayRoot, addOverlayStyle, removeOverlay, isOverlayEvent, isOverlayElement, HOST_TAG };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.overlay = api;
  }
})(globalThis);
