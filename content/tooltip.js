// @ts-check
/**
 * The hover tooltip, drawn in the overlay's Shadow DOM.
 *
 * Two styles (setting "Tooltip"):
 * - simple (default): only the margin, "±3.1%".
 * - detailed: value, margin and games; the interval bar; the verdict.
 */
(function (root) {
  'use strict';

  const GAP = 8;
  const VIEWPORT_PADDING = 8;
  const BAR_WIDTH = 216;
  /** Space added on both sides of the bar's scale so the band and its labels never touch the edges. */
  const BAR_PADDING_SHARE = 0.18;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const VERDICT_TEXT = {
    above: { glyph: '▲', key: 'verdictAbove' },
    below: { glyph: '▼', key: 'verdictBelow' },
    inconclusive: { glyph: '≈', key: 'verdictInconclusive' },
  };

  const STYLES = `
    .tip {
      --bg: rgba(22, 24, 29, .96);
      --border: rgba(255, 255, 255, .08);
      --text: #e8e9ec;
      --muted: #9aa0aa;
      --track: rgba(255, 255, 255, .10);
      --above: #6cc2b4;
      --below: #e3a464;
      --neutral: #a3a9b3;
      --shadow: rgba(0, 0, 0, .28);
      --arrow-x: 50%;
      --slide: 4px;
      position: fixed;
      top: 0;
      left: 0;
      box-sizing: border-box;
      color: var(--text);
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 10px;
      box-shadow: 0 8px 24px var(--shadow);
      backdrop-filter: blur(8px);
      font: 13px/1.35 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      font-variant-numeric: tabular-nums;
      pointer-events: none;
      opacity: 0;
      transform: translateY(var(--slide));
      transition: opacity 120ms ease-out, transform 120ms ease-out;
    }
    .tip.light {
      --bg: rgba(255, 255, 255, .97);
      --border: rgba(0, 0, 0, .08);
      --text: #1b1d22;
      --muted: #6b7079;
      --track: rgba(0, 0, 0, .08);
      --above: #1f7f72;
      --below: #b26516;
      --neutral: #6b7079;
      --shadow: rgba(0, 0, 0, .14);
    }
    .tip.below { --slide: -4px; }
    .tip.visible { opacity: 1; transform: none; }
    @media (prefers-reduced-motion: reduce) {
      .tip { transition: none; transform: none; }
    }

    /* Arrow pointing at the value. */
    .tip::after {
      content: "";
      position: absolute;
      left: var(--arrow-x);
      bottom: -5px;
      width: 8px;
      height: 8px;
      background: inherit;
      border-right: 1px solid var(--border);
      border-bottom: 1px solid var(--border);
      transform: translateX(-50%) rotate(45deg);
      backdrop-filter: none;
    }
    .tip.below::after { bottom: auto; top: -5px; transform: translateX(-50%) rotate(225deg); }

    .tip.simple {
      padding: 5px 9px 6px;
      border-radius: 8px;
      font-size: 13.5px;
      font-weight: 600;
      white-space: nowrap;
    }
    .tip.simple::after { width: 7px; height: 7px; bottom: -4px; }
    .tip.simple.below::after { top: -4px; }

    .tip.detailed { width: 240px; padding: 10px 12px 11px; }
    .head { display: flex; align-items: baseline; gap: 8px; }
    .value { font-size: 15px; font-weight: 600; letter-spacing: -0.01em; }
    .margin { font-size: 15px; }
    .games { margin-left: auto; font-size: 12px; color: var(--muted); white-space: nowrap; }
    .bar { display: block; margin: 8px 0 6px; overflow: visible; }
    .verdict { display: flex; gap: 6px; align-items: baseline; font-size: 12.5px; }
    .verdict .glyph { width: 10px; font-size: 10px; text-align: center; }
    .verdict.above { color: var(--above); }
    .verdict.below { color: var(--below); }
    .verdict.inconclusive .glyph { color: var(--neutral); }
    .warning { margin-top: 2px; font-size: 12.5px; color: var(--below); }
  `;

  /** @type {HTMLDivElement | null} */
  let tip = null;
  /** The user's choice; auto follows the page. @type {Settings['theme']} */
  let theme = 'auto';

  // ---------------------------------------------------------------- DOM helpers

  /**
   * @param {string} tag
   * @param {string} [className]
   * @param {string} [text]
   * @returns {HTMLElement}
   */
  function html(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  /**
   * @param {string} tag
   * @param {Record<string, string | number>} attributes
   * @param {string} [text]
   * @returns {SVGElement}
   */
  function svg(tag, attributes, text) {
    const element = /** @type {SVGElement} */ (document.createElementNS(SVG_NS, tag));
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
    if (text !== undefined) element.textContent = text;
    return element;
  }

  // ---------------------------------------------------------------- theme

  /**
   * @param {string} css  A computed color such as "rgb(22, 24, 29)" or "rgba(0, 0, 0, 0)".
   * @returns {{ r: number, g: number, b: number, a: number } | null}
   */
  function parseColor(css) {
    const match = css.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)/);
    if (!match) return null;
    const alpha = match[4] === undefined ? 1 : match[4].endsWith('%') ? parseFloat(match[4]) / 100 : parseFloat(match[4]);
    return { r: Number(match[1]), g: Number(match[2]), b: Number(match[3]), a: alpha };
  }

  /**
   * Relative luminance as defined by WCAG, 0 (black) to 1 (white).
   * @param {{ r: number, g: number, b: number }} color
   */
  function luminance({ r, g, b }) {
    const channel = (/** @type {number} */ c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  }

  /** @param {Settings['theme']} next */
  function setTheme(next) {
    theme = next;
  }

  /**
   * Dark or light: the user's choice, else from the background actually behind the value. Most stats
   * sites are dark whatever the OS setting, so the OS preference is only the fallback.
   * @param {Element} element
   * @returns {'dark' | 'light'}
   */
  function detectTheme(element) {
    if (theme !== 'auto') return theme;
    for (let node = /** @type {Element | null} */ (element); node; node = node.parentElement) {
      const color = parseColor(getComputedStyle(node).backgroundColor);
      if (color && color.a >= 0.5) return luminance(color) < 0.3 ? 'dark' : 'light';
    }
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  // ---------------------------------------------------------------- content

  /**
   * @param {Annotation} annotation
   * @param {number} fraction
   */
  function toPage(annotation, fraction) {
    return MarginOverlay.stats.fromFraction(fraction, annotation.candidate.metric.scale);
  }

  /**
   * @param {Annotation} annotation
   * @returns {HTMLElement[]}
   */
  function simpleContent(annotation) {
    const { format } = MarginOverlay;
    return [html('span', 'margin', format.formatMargin(toPage(annotation, annotation.analysis.margin), annotation.notation))];
  }

  /**
   * The interval bar: band = interval, tick = value, dashed line = reference.
   * @param {Annotation} annotation
   * @returns {SVGElement}
   */
  function intervalBar(annotation) {
    const { format } = MarginOverlay;
    const { analysis, notation } = annotation;
    const labelNotation = { ...notation, percent: false };
    const lower = toPage(annotation, analysis.lower);
    const upper = toPage(annotation, analysis.upper);
    const value = toPage(annotation, analysis.value);
    const reference = analysis.reference === null ? null : toPage(annotation, analysis.reference);

    // The scale fits the interval and the reference, with some room on both sides.
    let min = Math.min(lower, reference ?? lower);
    let max = Math.max(upper, reference ?? upper);
    const padding = (max - min) * BAR_PADDING_SHARE || 1;
    min -= padding;
    max += padding;
    const x = (/** @type {number} */ v) => ((v - min) / (max - min)) * BAR_WIDTH;

    const top = reference === null ? 2 : 14;
    const trackY = top + 5;
    const labelY = trackY + 6 + 13;
    const bandColor = analysis.verdict === 'above' ? 'var(--above)' : analysis.verdict === 'below' ? 'var(--below)' : 'var(--neutral)';

    const bar = svg('svg', { class: 'bar', width: BAR_WIDTH, height: labelY + 3, viewBox: `0 0 ${BAR_WIDTH} ${labelY + 3}` });
    bar.append(
      svg('rect', { x: 0, y: trackY, width: BAR_WIDTH, height: 6, rx: 3, fill: 'var(--track)' }),
      svg('rect', { x: x(lower), y: trackY, width: Math.max(2, x(upper) - x(lower)), height: 6, rx: 3, fill: bandColor, opacity: 0.9 }),
      svg('rect', { x: x(value) - 1, y: trackY - 4, width: 2, height: 14, rx: 1, fill: 'var(--text)' })
    );
    if (reference !== null) {
      const rx = x(reference) + 0.5;
      bar.append(
        svg('line', { x1: rx, x2: rx, y1: top - 1, y2: trackY + 10, stroke: 'var(--muted)', 'stroke-width': 1, 'stroke-dasharray': '2 2' }),
        svg('text', { x: rx, y: top - 4, 'font-size': 10.5, fill: 'var(--muted)', 'text-anchor': 'middle' }, format.formatReference(reference, notation))
      );
    }

    const lowerText = format.formatPoint(lower, labelNotation);
    const upperText = format.formatPoint(upper, labelNotation);
    // Roughly 6.5px per character at 11px; if the two labels would collide, write the range once in the middle.
    const labelsCollide = x(upper) - x(lower) < (lowerText.length + upperText.length) * 3.3 + 8;
    if (labelsCollide) {
      bar.append(svg('text', { x: (x(lower) + x(upper)) / 2, y: labelY, 'font-size': 11, fill: 'var(--text)', 'text-anchor': 'middle' }, `${lowerText} – ${upperText}`));
    } else {
      bar.append(
        svg('text', { x: x(lower), y: labelY, 'font-size': 11, fill: 'var(--text)', 'text-anchor': 'middle' }, lowerText),
        svg('text', { x: x(upper), y: labelY, 'font-size': 11, fill: 'var(--text)', 'text-anchor': 'middle' }, upperText)
      );
    }
    return bar;
  }

  /**
   * @param {Annotation} annotation
   * @returns {Element[]}
   */
  function detailedContent(annotation) {
    const { format, i18n } = MarginOverlay;
    const { analysis, notation, candidate } = annotation;

    const head = html('div', 'head');
    head.append(
      html('span', 'value', candidate.token.raw.trim()),
      html('span', 'margin', format.formatMargin(toPage(annotation, analysis.margin), notation)),
      html('span', 'games', i18n.t('gamesCount', format.formatCount(candidate.n, { lang: notation.lang, approximate: candidate.nApproximate })))
    );

    /** @type {Element[]} */
    const parts = [head, intervalBar(annotation)];
    if (analysis.verdict && analysis.reference !== null) {
      const { glyph, key } = VERDICT_TEXT[analysis.verdict];
      const verdict = html('div', `verdict ${analysis.verdict}`);
      verdict.append(html('span', 'glyph', glyph), html('span', '', i18n.t(key, format.formatReference(toPage(annotation, analysis.reference), notation))));
      parts.push(verdict);
    }
    if (analysis.sampleWarning) {
      parts.push(html('div', 'warning', i18n.t(analysis.sampleWarning === 'very-small' ? 'sampleVerySmall' : 'sampleSmall')));
    }
    return parts;
  }

  // ---------------------------------------------------------------- showing

  /**
   * Shows the tooltip above the value (or below it if there's no room), inside the viewport.
   * @param {Annotation} annotation
   * @param {DOMRect} anchor  The rectangle of the value's characters under the pointer.
   * @param {'simple' | 'detailed'} style
   */
  function show(annotation, anchor, style) {
    const shadow = MarginOverlay.overlay.overlayRoot();
    MarginOverlay.overlay.addOverlayStyle('moe-tooltip-style', STYLES);
    if (!tip) {
      tip = /** @type {HTMLDivElement} */ (html('div'));
      tip.setAttribute('role', 'tooltip');
    }
    // Also when the page threw our layer away and a new one was made.
    if (tip.getRootNode() !== shadow) shadow.append(tip);

    tip.className = `tip ${style} ${detectTheme(annotation.candidate.valueElement)}`;
    tip.replaceChildren(...(style === 'detailed' ? detailedContent(annotation) : simpleContent(annotation)));

    // Measure at the final size, then place.
    const { width, height } = tip.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
    const centerX = anchor.left + anchor.width / 2;

    let top = anchor.top - GAP - height;
    const below = top < VIEWPORT_PADDING;
    if (below) top = anchor.bottom + GAP;
    top = Math.max(VIEWPORT_PADDING, Math.min(top, viewportHeight - height - VIEWPORT_PADDING));
    const left = Math.max(VIEWPORT_PADDING, Math.min(centerX - width / 2, viewportWidth - width - VIEWPORT_PADDING));

    tip.classList.toggle('below', below);
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
    tip.style.setProperty('--arrow-x', `${Math.round(Math.max(10, Math.min(centerX - left, width - 10)))}px`);

    // Restart the fade-in even when moving straight from one value to the next.
    tip.getBoundingClientRect();
    tip.classList.add('visible');
  }

  function hide() {
    tip?.classList.remove('visible');
  }

  function destroy() {
    tip?.remove();
    tip = null;
  }

  const api = { show, hide, destroy, detectTheme, setTheme };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.tooltip = api;
  }
})(globalThis);
