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
   * The element's text nodes in document order, each with the index where it starts in the joined text.
   * @param {Element} element
   * @returns {{ node: Text, start: number }[]}
   */
  function textChunks(element) {
    const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        INVISIBLE_PARENTS.has(node.parentElement?.tagName ?? '') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    });
    /** @type {{ node: Text, start: number }[]} */
    const chunks = [];
    let start = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = /** @type {Text} */ (node);
      chunks.push({ node: text, start });
      start += text.data.length;
    }
    return chunks;
  }

  /**
   * The element's visible text (all text nodes joined, without scripts and styles).
   * @param {Element} element
   * @returns {string}
   */
  function textOf(element) {
    return textChunks(element)
      .map((chunk) => chunk.node.data)
      .join('');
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
   * A label for a header cell: its text, or the title / aria-label sites put on icon-only headers.
   * @param {Element} cell
   * @returns {string}
   */
  function labelOf(cell) {
    const attributeLabels = [cell.getAttribute('title'), cell.getAttribute('aria-label')];
    for (const child of cell.querySelectorAll('[title], [aria-label]')) {
      attributeLabels.push(child.getAttribute('title'), child.getAttribute('aria-label'));
    }
    return [textOf(cell), ...attributeLabels].filter(Boolean).join(' ');
  }

  const api = { textOf, positionOf, containingElement, langOf, labelOf };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.text = api;
  }
})(globalThis);
