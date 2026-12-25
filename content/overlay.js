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

  // ---------------------------------------------------------------- layers of the page
  //
  // Sites put invisible links or buttons over whole rows to make them clickable.
  // The mouse then only ever meets that layer, not the numbers below it.

  /** More solid than this, and nobody reads the text behind it. */
  const SOLID_ALPHA = 0.8;
  const PICTURES = new Set(['IMG', 'VIDEO', 'CANVAS', 'IFRAME', 'EMBED', 'OBJECT']);

  /**
   * @param {string} color  A computed color: "rgb(1, 2, 3)", "rgba(1, 2, 3, 0.5)", "oklch(0.7 0.1 200 / 0.5)".
   * @returns {number}  0 (see-through) to 1.
   */
  function alphaOf(color) {
    if (color === 'transparent') return 0;
    const alpha = color.match(/^rgba\(.*,\s*([\d.]+)\)$/) ?? color.match(/\/\s*([\d.]+)\)$/);
    return alpha ? Number(alpha[1]) : 1;
  }

  /**
   * Whether an element hides what is behind it: a menu or a cookie banner does,
   * a transparent link over a table row doesn't.
   * @param {Element} element
   * @returns {boolean}
   */
  function hidesWhatIsBehind(element) {
    const style = getComputedStyle(element);
    const blurs = Boolean(style.backdropFilter) && style.backdropFilter !== 'none';
    const hasPicture = PICTURES.has(element.tagName) || style.backgroundImage.includes('url(');
    let alpha = blurs || hasPicture ? 1 : alphaOf(style.backgroundColor);
    for (let e = /** @type {Element | null} */ (element); e && alpha >= SOLID_ALPHA; e = e.parentElement) alpha *= Number(getComputedStyle(e).opacity);
    return alpha >= SOLID_ALPHA;
  }

  /**
   * The innermost element inside `parent` at this point that passes the test.
   * Goes by position, because the browser's own search leaves out elements
   * with `pointer-events: none`, and sites set that on text below a link.
   * @param {Element} parent
   * @param {number} x
   * @param {number} y
   * @param {(element: Element) => boolean} test
   * @param {Set<Element>} seen  Elements already looked at.
   * @returns {Element | null}
   */
  function innermostAt(parent, x, y, test, seen) {
    for (let child = parent.lastElementChild; child; child = child.previousElementSibling) {
      if (seen.has(child)) continue;
      const rect = child.getBoundingClientRect();
      // Only elements without a box (`display: contents`) have no size but still content.
      const hasBox = rect.width > 0 || rect.height > 0;
      if (hasBox ? x < rect.left || x > rect.right || y < rect.top || y > rect.bottom : child.childElementCount === 0) continue;
      const found = innermostAt(child, x, y, test, seen);
      if (found) return found;
    }
    seen.add(parent);
    return test(parent) && parent.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ? parent : null;
  }

  /**
   * The first element at this point, from the top down, that passes the test.
   * null if there is none, or something solid lies over it.
   * @param {number} x
   * @param {number} y
   * @param {(element: Element) => boolean} test
   * @returns {Element | null}
   */
  function visibleElementAt(x, y, test) {
    const stack = document.elementsFromPoint(x, y);
    /** @type {Set<Element>} */
    const seen = new Set();
    for (const [index, element] of stack.entries()) {
      if (isOverlayElement(element)) continue;
      const found = innermostAt(element, x, y, test, seen);
      // Reading styles costs more than finding elements, so only when there is something to find.
      if (found) return stack.slice(0, index).some((above) => !found.contains(above) && hidesWhatIsBehind(above)) ? null : found;
    }
    return null;
  }

  /**
   * @param {Element} element
   * @param {DOMRect} rect  The part of it that matters.
   * @returns {boolean}  True if something solid lies over the middle of the rectangle.
   */
  function isCovered(element, rect) {
    for (const above of document.elementsFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)) {
      if (above.contains(element) || element.contains(above)) return false;
      if (!isOverlayElement(above) && hidesWhatIsBehind(above)) return true;
    }
    return false;
  }

  const api = { visibleElementAt, isCovered, overlayRoot, addOverlayStyle, removeOverlay, isOverlayEvent, isOverlayElement, HOST_TAG };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.overlay = api;
  }
})(globalThis);
