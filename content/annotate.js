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
      decimals: MarginOverlay.format.displayDecimals(metric.scale, token.decimals),
    };
  }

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
    MarginOverlay.tooltip.hide();
  }

  /**
   * Replaces all annotations with these candidates.
   * @param {Candidate[]} candidates
   * @returns {ScanStatus}
   */
  function replaceAll(candidates) {
    if (!settings) throw new Error('annotate.init() must run first');
    clearAll();
    installPageStyle();

    /** @type {ScanStatus} */
    const status = { annotated: 0, skipped: 0, byStrategy: { rule: 0, table: 0, proximity: 0 } };
    for (const candidate of candidates) {
      /** @type {Analysis} */
      let analysis;
      try {
        analysis = MarginOverlay.stats.analyze({
          value: MarginOverlay.stats.toFraction(candidate.token.value, candidate.metric.scale),
          n: candidate.n,
          metric: candidate.metric,
          confidence: settings.confidence,
        });
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        status.skipped++;
        continue;
      }

      const { startNode, startOffset, endNode, endOffset } = candidate.position;
      const range = document.createRange();
      range.setStart(startNode, startOffset);
      range.setEnd(endNode, endOffset);

      const tier = MarginOverlay.detect.tierOf(candidate.confidence);
      const element = candidate.valueElement;
      const list = annotations.get(element) ?? [];
      list.push({ candidate, range, analysis, notation: notationFor(candidate), tier });
      annotations.set(element, list);

      element.setAttribute('data-moe', tier);
      if (analysis.verdict) element.setAttribute('data-moe-verdict', analysis.verdict);
      if (useHighlights) highlightNamed(HIGHLIGHT_NAMES[tier]).add(range);

      status.annotated++;
      status.byStrategy[candidate.strategy]++;
    }
    return status;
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
    const element = target instanceof Element ? target.closest('[data-moe]') : null;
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

  const LISTENER_OPTIONS = { passive: true, capture: true };

  function addListeners() {
    document.addEventListener('pointerover', onPointer, LISTENER_OPTIONS);
    document.addEventListener('pointermove', onPointer, LISTENER_OPTIONS);
    // The tooltip is fixed to the viewport, so it would drift away from a scrolled value.
    window.addEventListener('scroll', hideNow, LISTENER_OPTIONS);
    window.addEventListener('blur', hideNow);
  }

  function removeListeners() {
    document.removeEventListener('pointerover', onPointer, LISTENER_OPTIONS);
    document.removeEventListener('pointermove', onPointer, LISTENER_OPTIONS);
    window.removeEventListener('scroll', hideNow, LISTENER_OPTIONS);
    window.removeEventListener('blur', hideNow);
  }

  // ---------------------------------------------------------------- lifecycle

  /**
   * @param {{ settings: Settings, environment: { highlightDecoration: boolean } }} options
   */
  function init(options) {
    settings = options.settings;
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
    for (const element of document.querySelectorAll('[data-moe]')) list.push(...(annotations.get(element) ?? []));
    return list;
  }

  const api = { init, replaceAll, clearAll, destroy, updateSettings, allAnnotations };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.annotate = api;
  }
})(globalThis);
