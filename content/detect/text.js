// @ts-check
/**
 * Reading text out of the page and pointing back at exact characters.
 *
 * A number like "51.2%" can be split over several text nodes
 * ("51.2<span>%</span>"), so the detectors work on an element's joined text
 * and positionOf maps character offsets back to text nodes for a Range.
 */

/**
 * @typedef {object} TextPosition  Where a number sits in the page; enough to build a Range.
 * @property {Text} startNode
 * @property {number} startOffset
 * @property {Text} endNode
 * @property {number} endOffset
 */

(function (root) {
  'use strict';

  /** Text inside these is never visible page content. */
  const INVISIBLE_PARENTS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);

  /**
   * True if two neighbouring pieces of text would be read as one word on the
   * page. "52.4" + "%" belong together; a name and the count after it, in the
   * next element, don't ("Ezreal" + "8,434 games").
   * @param {Text} before
   * @param {Text} after
   * @returns {boolean}
   */
  function isContinued(before, after) {
    if (before.parentNode === after.parentNode) return true;
    if (/[\s+\-\u2212\u00B1.,(]$/.test(before.data)) return true;
    return /^(?:[\s%.,)]|[kKmM](?![\p{L}\p{N}]))/u.test(after.data);
  }

  /**
   * The element's text nodes in document order, each with the index where it
   * starts in the joined text. Subtrees with the `hidden` attribute are left
   * out: sites keep whole tooltips in them.
   * @param {Element} element
   * @returns {{ node: Text, start: number }[]}
   */
  function textChunks(element) {
    /** @type {{ node: Text, start: number }[]} */
    const chunks = [];
    let start = 0;
    /** @type {Text | null} */
    let previous = null;
    // A plain walk instead of a TreeWalker: this runs thousands of times per scan.
    /** @param {Element} parent */
    const visit = (parent) => {
      for (let node = parent.firstChild; node; node = node.nextSibling) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          const child = /** @type {Element} */ (node);
          if (!INVISIBLE_PARENTS.has(child.tagName) && !child.hasAttribute('hidden')) visit(child);
        } else if (node.nodeType === Node.TEXT_NODE) {
          const text = /** @type {Text} */ (node);
          if (text.data === '') continue;
          if (previous && !isContinued(previous, text)) start++; // room for the space textOf puts there
          chunks.push({ node: text, start });
          start += text.data.length;
          previous = text;
        }
      }
    };
    visit(element);
    return chunks;
  }

  /**
   * The element's visible text: all text nodes joined, with a space where two
   * elements meet, without scripts, styles and hidden parts.
   * @param {Element} element
   * @returns {string}
   */
  function textOf(element) {
    let text = '';
    for (const { node, start } of textChunks(element)) text += (start > text.length ? ' ' : '') + node.data;
    return text;
  }

  /**
   * Where a text node's character sits in textOf(element).
   * @param {Element} element
   * @param {Text} node
   * @param {number} offset
   * @returns {number}  -1 if the node isn't part of the element's text.
   */
  function indexIn(element, node, offset) {
    const chunk = textChunks(element).find((c) => c.node === node);
    return chunk ? chunk.start + offset : -1;
  }

  /**
   * Maps a character range of textOf(element) back to text nodes.
   * @param {Element} element
   * @param {number} start  Index of the first character.
   * @param {number} end  Index after the last character.
   * @returns {TextPosition | null}
   */
  function positionOf(element, start, end) {
    const chunks = textChunks(element);
    /** @type {{ node: Text, offset: number } | null} */
    let from = null;
    /** @type {{ node: Text, offset: number } | null} */
    let to = null;
    for (const chunk of chunks) {
      const chunkEnd = chunk.start + chunk.node.data.length;
      if (!from && start >= chunk.start && start < chunkEnd) from = { node: chunk.node, offset: start - chunk.start };
      if (!to && end > chunk.start && end <= chunkEnd) to = { node: chunk.node, offset: end - chunk.start };
    }
    if (!from || !to) return null;
    return { startNode: from.node, startOffset: from.offset, endNode: to.node, endOffset: to.offset };
  }

  /**
   * The innermost element that contains the whole position: what gets the data-moe attribute.
   * @param {TextPosition} position
   * @returns {Element | null}
   */
  function containingElement(position) {
    const range = position.startNode.ownerDocument.createRange();
    range.setStart(position.startNode, position.startOffset);
    range.setEnd(position.endNode, position.endOffset);
    const container = range.commonAncestorContainer;
    return container.nodeType === Node.ELEMENT_NODE ? /** @type {Element} */ (container) : container.parentElement;
  }

  /**
   * The language the page writes this element's numbers in.
   * @param {Element} element
   * @returns {string}
   */
  function langOf(element) {
    return element.closest('[lang]')?.getAttribute('lang') || element.ownerDocument.documentElement.lang || navigator.language || 'en';
  }

  /**
   * What the title / aria-label attributes on a header cell say. Icon-only
   * headers have nothing else; on others they are often whole explanations.
   * @param {Element} cell
   * @returns {string}
   */
  function hintOf(cell) {
    const hints = [];
    for (const node of [cell, ...cell.querySelectorAll('[title], [aria-label]')]) hints.push(node.getAttribute('title'), node.getAttribute('aria-label'));
    return hints.filter(Boolean).join(' ');
  }

  const api = { textChunks, textOf, indexIn, positionOf, containingElement, langOf, hintOf };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.text = api;
  }
})(globalThis);
