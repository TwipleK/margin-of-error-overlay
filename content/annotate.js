// @ts-check
/**
 * Marks detected values on the page without changing its DOM tree.
 *
 * - The underline is drawn with the CSS Custom Highlight API over a Range of the
 *   number's exact characters. Where that can't draw underlines (no API, or
 *   Firefox before 146), an attribute selector underlines the whole element.
 * - The containing element gets data-moe="ok|weak|lowconf" and, when there is a
 *   verdict, data-moe-verdict, which the dimming rule uses. Nothing else changes.
 * - One delegated pointer listener shows the tooltip.
 */

/**
 * @typedef {object} Annotation
 * @property {Candidate} candidate
 * @property {Range} range  Exactly the number's characters.
 * @property {Analysis} analysis
 * @property {Notation} notation  How to write numbers back the way the page does.
 * @property {import('./detect/index.js').Tier} tier
 */

/**
 * @typedef {object} ScanStatus
 * @property {number} annotated
 * @property {number} skipped  Values whose numbers make no statistical sense (e.g. a rate above 100%).
 * @property {Record<import('./detect/index.js').Strategy, number>} byStrategy
 */

(function (root) {
  'use strict';

  const HIGHLIGHT_NAMES = { ok: 'moe-ok', weak: 'moe-ok', lowconf: 'moe-lowconf' };
  const SHOW_DELAY_MS = 150;
  const HIDE_DELAY_MS = 80;
  /** Pointer slack around the number's characters, in px. */
  const HIT_SLACK = 2;

  /** @type {WeakMap<Element, Annotation[]>} */
  let annotations = new WeakMap();
  /** @type {Settings | null} */
  let settings = null;
  let useHighlights = false;
  /**
   * @typedef {object} PageStyle
   * @property {(css: string) => void} update
   * @property {() => boolean} isInstalled  False once the page has replaced its adopted sheets.
   * @property {() => void} remove
   */
  /** @type {PageStyle | null} */
  let pageStyle = null;

  // ---------------------------------------------------------------- page stylesheet

  /**
   * @returns {string}  The page-level CSS for the current settings.
   */
  function pageCss() {
    // Plain currentColor on purpose: Chrome resolves color-mix(currentColor …) inside
    // ::highlight against the root element, which hides the dots on dark sections.
    const underline = 'underline dotted';
    const lowUnderline = 'underline dashed';
    const rules = [];
    if (useHighlights) {
      rules.push(`::highlight(moe-ok) { text-decoration: ${underline}; }`);
      rules.push(`::highlight(moe-lowconf) { text-decoration: ${lowUnderline}; }`);
    } else {
      rules.push(`[data-moe="ok"], [data-moe="weak"] { text-decoration: ${underline}; text-underline-offset: 3px; }`);
      rules.push(`[data-moe="lowconf"] { text-decoration: ${lowUnderline}; text-underline-offset: 3px; }`);
    }
    if (settings?.dimInconclusive) {
      rules.push('[data-moe][data-moe-verdict="inconclusive"] { opacity: .55; transition: opacity 150ms ease-out; }');
      rules.push('@media (prefers-reduced-motion: reduce) { [data-moe] { transition: none !important; } }');
    }
    return rules.join('\n');
  }

  /**
   * Adds our rules to the page as a constructed stylesheet, which puts no node in
   * the DOM, or updates them if they're already there.
   */
  function installPageStyle() {
    const css = pageCss();
    if (pageStyle?.isInstalled()) {
      pageStyle.update(css);
      return;
    }
    pageStyle?.remove();
    pageStyle = adoptStyleSheet(css);
  }

  /**
   * @param {string} css
   * @returns {PageStyle}
   */
  function adoptStyleSheet(css) {
    const pageDocument = /** @type {any} */ (document).wrappedJSObject;
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      return sheetHandle(sheet, () => document.adoptedStyleSheets);
    } catch (error) {
      if (!pageDocument) throw error;
    }
    // Firefox content scripts see the page through Xray wrappers, and older
    // versions (145 is one) can't read document.adoptedStyleSheets through them.
    // The page's own CSSStyleSheet and array work there.
    const sheet = new (/** @type {any} */ (window).wrappedJSObject.CSSStyleSheet)();
    sheet.replaceSync(css);
    pageDocument.adoptedStyleSheets.push(sheet);
    return sheetHandle(sheet, () => pageDocument.adoptedStyleSheets);
  }

  /**
   * @param {CSSStyleSheet} sheet  An adopted sheet.
   * @param {() => CSSStyleSheet[]} adopted  Reads the document's adopted sheets.
   * @returns {PageStyle}
   */
  function sheetHandle(sheet, adopted) {
    return {
      update: (css) => sheet.replaceSync(css),
      isInstalled: () => adopted().includes(sheet),
      remove: () => {
        const sheets = adopted();
        const index = sheets.indexOf(sheet);
        if (index >= 0) sheets.splice(index, 1);
      },
    };
  }

  // ---------------------------------------------------------------- highlights

  /**
   * @param {{ highlightDecoration: boolean }} environment
   * @returns {boolean}
   */
  function canUseHighlights(environment) {
    return environment.highlightDecoration && typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight === 'function';
  }

  /**
   * @param {string} name
   * @returns {Highlight}
   */
  function highlightNamed(name) {
    let highlight = CSS.highlights.get(name);
    if (!highlight) {
      highlight = new Highlight();
      CSS.highlights.set(name, highlight);
    }
    return highlight;
  }

  // ---------------------------------------------------------------- annotating

  /**
   * @param {Candidate} candidate
   * @returns {Notation}
   */
  function notationFor(candidate) {
    const { token, metric, lang } = candidate;
    return {
      lang,
      percent: token.kind === 'percent' || token.kind === 'delta',
      signed: metric.valueType === 'change',
      decimals: MarginOverlay.format.displayDecimals(metric.scale, token.decimals, settings?.decimals),
    };
  }

  /**
   * Elements that carry annotations. Kept besides the WeakMap so partial
   * re-scans can find what lies inside a changed part of the page.
   * @type {Set<Element>}
   */
  let annotatedElements = new Set();
  /** Values the last scans couldn't analyse (n too small, rate out of range). */
  let skipped = 0;

  /** Removes every highlight, attribute and stored annotation. */
  function clearAll() {
    if (useHighlights) {
      for (const name of new Set(Object.values(HIGHLIGHT_NAMES))) CSS.highlights.get(name)?.clear();
    }
    for (const element of document.querySelectorAll('[data-moe]')) {
      element.removeAttribute('data-moe');
      element.removeAttribute('data-moe-verdict');
    }
    annotations = new WeakMap();
    annotatedElements = new Set();
    skipped = 0;
    MarginOverlay.tooltip.hide();
  }

  /**
   * Removes the annotations of one element.
   * @param {Element} element
   */
  function unannotate(element) {
    for (const annotation of annotations.get(element) ?? []) {
      if (useHighlights) CSS.highlights.get(HIGHLIGHT_NAMES[annotation.tier])?.delete(annotation.range);
      if (annotation === shown || annotation === pending) hideNow();
    }
    element.removeAttribute('data-moe');
    element.removeAttribute('data-moe-verdict');
    annotations.delete(element);
    annotatedElements.delete(element);
  }

  /**
   * @param {Candidate[]} candidates
   */
  function addCandidates(candidates) {
    if (!settings) throw new Error('annotate.init() must run first');
    installPageStyle();
    for (const candidate of candidates) {
      const element = candidate.valueElement;
      // A slow scan can outlive the page it read; the next scan picks up the change.
      if (!element.isConnected || !candidate.position.startNode.isConnected || annotatedElements.has(element)) continue;

      /** @type {Analysis} */
      let analysis;
      try {
        analysis = MarginOverlay.stats.analyze({
          value: MarginOverlay.stats.toFraction(candidate.token.value, candidate.metric.scale),
          n: candidate.n,
          metric: candidate.metric,
          confidence: settings.confidence,
          minSample: settings.minSample,
        });
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        skipped++;
        continue;
      }

      const { startNode, startOffset, endNode, endOffset } = candidate.position;
      const range = document.createRange();
      try {
        range.setStart(startNode, startOffset);
        range.setEnd(endNode, endOffset);
      } catch {
        continue; // the text changed length since detection
      }

      const tier = MarginOverlay.detect.tierOf(candidate.confidence);
      annotations.set(element, [{ candidate, range, analysis, notation: notationFor(candidate), tier }]);
      annotatedElements.add(element);

      element.setAttribute('data-moe', tier);
      if (analysis.verdict) element.setAttribute('data-moe-verdict', analysis.verdict);
      if (useHighlights) highlightNamed(HIGHLIGHT_NAMES[tier]).add(range);
    }
  }

  /** @returns {ScanStatus} */
  function currentStatus() {
    /** @type {ScanStatus} */
    const status = { annotated: 0, skipped, byStrategy: { rule: 0, table: 0, proximity: 0 } };
    for (const element of annotatedElements) {
      for (const annotation of annotations.get(element) ?? []) {
        status.annotated++;
        status.byStrategy[annotation.candidate.strategy]++;
      }
    }
    return status;
  }

  /**
   * Replaces all annotations with these candidates.
   * @param {Candidate[]} candidates
   * @returns {ScanStatus}
   */
  function replaceAll(candidates) {
    if (!settings) throw new Error('annotate.init() must run first');
    clearAll();
    addCandidates(candidates);
    return currentStatus();
  }

  /**
   * Replaces the annotations inside the given parts of the page (and of
   * anything no longer in the page) with these candidates, found in those parts.
   * @param {Element[]} roots
   * @param {Candidate[]} candidates
   * @returns {ScanStatus}
   */
  function replaceWithin(roots, candidates) {
    for (const element of [...annotatedElements]) {
      if (!element.isConnected || roots.some((root) => root.contains(element))) unannotate(element);
    }
    addCandidates(candidates);
    return currentStatus();
  }

  /**
   * The containers (tables, cards, rule rows) of the current annotations.
   * @returns {Set<Element>}
   */
  function annotatedContainers() {
    /** @type {Set<Element>} */
    const containers = new Set();
    for (const element of annotatedElements) {
      for (const annotation of annotations.get(element) ?? []) containers.add(annotation.candidate.container);
    }
    return containers;
  }

  // ---------------------------------------------------------------- hover

  /** The value whose tooltip is visible. @type {Annotation | null} */
  let shown = null;
  /** The value waiting out the show delay. @type {Annotation | null} */
  let pending = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let showTimer;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let hideTimer;

  /**
   * The annotation whose characters are under the pointer, if any.
   * @param {EventTarget | null} target
   * @param {number} x
   * @param {number} y
   * @returns {{ annotation: Annotation, rect: DOMRect } | null}
   */
  function annotationAt(target, x, y) {
    let element = target instanceof Element ? target.closest('[data-moe]') : null;
    // Perhaps a see-through link or button lies over the row.
    if (!element && annotatedElements.size > 0) element = MarginOverlay.overlay.visibleElementAt(x, y, (e) => e.hasAttribute('data-moe'));
    if (!element) return null;
    for (const annotation of annotations.get(element) ?? []) {
      for (const rect of annotation.range.getClientRects()) {
        if (x >= rect.left - HIT_SLACK && x <= rect.right + HIT_SLACK && y >= rect.top - HIT_SLACK && y <= rect.bottom + HIT_SLACK) {
          return { annotation, rect };
        }
      }
    }
    return null;
  }

  function cancelShow() {
    clearTimeout(showTimer);
    showTimer = undefined;
    pending = null;
  }

  function cancelHide() {
    clearTimeout(hideTimer);
    hideTimer = undefined;
  }

  /** @param {PointerEvent} event */
  function onPointer(event) {
    const hit = annotationAt(event.target, event.clientX, event.clientY);
    const annotation = hit?.annotation ?? null;

    if (annotation && annotation === shown) {
      cancelShow();
      cancelHide();
      return;
    }
    if (hit && annotation !== pending) {
      cancelShow();
      pending = hit.annotation;
      // Moving from one value straight to the next switches at once, like native tooltips.
      showTimer = setTimeout(
        () => {
          cancelShow();
          cancelHide();
          shown = hit.annotation;
          MarginOverlay.tooltip.show(hit.annotation, hit.rect, settings?.tooltipStyle ?? 'simple');
        },
        shown ? 0 : SHOW_DELAY_MS
      );
      return;
    }
    if (!annotation) cancelShow();
    // Armed once, not on every move, so a moving pointer can't keep a stale tooltip up.
    if (shown && hideTimer === undefined) {
      hideTimer = setTimeout(() => {
        hideTimer = undefined;
        shown = null;
        MarginOverlay.tooltip.hide();
      }, HIDE_DELAY_MS);
    }
  }

  function hideNow() {
    cancelShow();
    cancelHide();
    shown = null;
    MarginOverlay.tooltip.hide();
  }

  /**
   * The mouse left the page, for example into the browser's address bar. Lifting
   * a finger counts as leaving too, but then the tooltip should stay readable.
   * @param {PointerEvent} event
   */
  function onLeavePage(event) {
    if (event.pointerType === 'mouse') hideNow();
  }

  const LISTENER_OPTIONS = { passive: true, capture: true };

  function addListeners() {
    document.addEventListener('pointerover', onPointer, LISTENER_OPTIONS);
    document.addEventListener('pointermove', onPointer, LISTENER_OPTIONS);
    // The tooltip is fixed to the viewport, so it would drift away from a scrolled value.
    window.addEventListener('scroll', hideNow, LISTENER_OPTIONS);
    document.documentElement.addEventListener('pointerleave', onLeavePage);
    window.addEventListener('blur', hideNow);
  }

  function removeListeners() {
    document.removeEventListener('pointerover', onPointer, LISTENER_OPTIONS);
    document.removeEventListener('pointermove', onPointer, LISTENER_OPTIONS);
    window.removeEventListener('scroll', hideNow, LISTENER_OPTIONS);
    document.documentElement.removeEventListener('pointerleave', onLeavePage);
    window.removeEventListener('blur', hideNow);
  }

  // ---------------------------------------------------------------- lifecycle

  /**
   * @param {{ settings: Settings, environment: { highlightDecoration: boolean } }} options
   */
  function init(options) {
    settings = options.settings;
    MarginOverlay.tooltip.setTheme(settings.theme);
    useHighlights = canUseHighlights(options.environment);
    installPageStyle();
    addListeners();
  }

  /** Removes everything: highlights, attributes, stylesheet, overlay and listeners. */
  function destroy() {
    hideNow();
    removeListeners();
    clearAll();
    if (useHighlights) for (const name of new Set(Object.values(HIGHLIGHT_NAMES))) CSS.highlights.delete(name);
    pageStyle?.remove();
    pageStyle = null;
    MarginOverlay.tooltip.destroy();
    MarginOverlay.overlay.removeOverlay();
  }

  /**
   * Applies changed settings to the page rules; the caller re-scans for the rest.
   * @param {Settings} next
   */
  function updateSettings(next) {
    settings = next;
    MarginOverlay.tooltip.setTheme(next.theme);
    hideNow();
    installPageStyle();
  }

  /**
   * Every current annotation, in page order. Used by peek mode.
   * @returns {Annotation[]}
   */
  function allAnnotations() {
    /** @type {Annotation[]} */
    const list = [];
    for (const element of annotatedElements) if (element.isConnected) list.push(...(annotations.get(element) ?? []));
    return list;
  }

  const api = { init, replaceAll, replaceWithin, annotatedContainers, clearAll, destroy, updateSettings, allAnnotations };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.annotate = api;
  }
})(globalThis);
