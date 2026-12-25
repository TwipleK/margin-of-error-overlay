// @ts-check
/**
 * Peek mode: while the peek key (default Alt) is held, every visible marked
 * value shows a small "±3.1" badge right after it. Badges live in the overlay's
 * Shadow DOM and follow the page while it scrolls.
 */
(function (root) {
  'use strict';

  /**
   * Badges sit like a superscript above the end of the value: tables leave
   * little room to the right, but there is usually space above the text line.
   */
  const OVERLAP_X = 6;
  const RAISE = 0.62;
  /** A shorter press of Alt is meant for the browser: it opens the menu bar. */
  const TAP_MS = 250;
  /** Pixels per "line" for mice that report lines instead of pixels. */
  const LINE_PX = 18;

  const STYLES = `
    .peek { position: fixed; inset: 0; pointer-events: none; }
    .badge {
      position: fixed;
      top: 0;
      left: 0;
      box-sizing: border-box;
      padding: 0 5px;
      border-radius: 999px;
      font: 600 10px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      color: #e8e9ec;
      background: rgba(22, 24, 29, .82);
    }
    .badge.light { color: #1b1d22; background: rgba(255, 255, 255, .9); box-shadow: 0 0 0 1px rgba(0, 0, 0, .08); }
    .badge.above { color: #6cc2b4; }
    .badge.below { color: #e3a464; }
    .badge.light.above { color: #1f7f72; }
    .badge.light.below { color: #b26516; }
  `;

  /** @type {() => Settings} */
  let currentSettings = () => /** @type {any} */ ({ peekKey: 'Alt' });
  /** @type {HTMLDivElement | null} */
  let layer = null;
  /** @type {{ annotation: Annotation, badge: HTMLElement }[]} */
  let badges = [];
  let frame = 0;
  let shownAt = 0;
  let running = false;

  /**
   * True while the user is typing, where the key belongs to the text field.
   * @param {EventTarget | null} target
   */
  function isTyping(target) {
    const element = /** @type {Element | null} */ (target instanceof Element ? target : null);
    return Boolean(element?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
  }

  // ---------------------------------------------------------------- badges

  /**
   * @param {Annotation} annotation
   * @returns {HTMLElement}
   */
  function makeBadge(annotation) {
    const { format, stats, tooltip } = MarginOverlay;
    const badge = document.createElement('span');
    const theme = tooltip.detectTheme(annotation.candidate.valueElement);
    badge.className = `badge ${theme} ${annotation.analysis.verdict ?? ''}`;
    badge.textContent = format.formatMargin(
      stats.fromFraction(annotation.analysis.margin, annotation.candidate.metric.scale),
      annotation.notation
    );
    return badge;
  }

  /** Puts each badge after its value; hides those whose value is off screen or behind a banner. */
  function place() {
    frame = 0;
    const width = document.documentElement.clientWidth || window.innerWidth;
    const height = document.documentElement.clientHeight || window.innerHeight;
    for (const { annotation, badge } of badges) {
      const rects = annotation.range.getClientRects();
      const rect = rects[rects.length - 1];
      const onScreen = rect && rect.width > 0 && rect.bottom > 0 && rect.top < height && rect.right > 0 && rect.left < width;
      const visible = onScreen && !MarginOverlay.overlay.isCovered(annotation.candidate.valueElement, rect);
      badge.hidden = !visible;
      if (!visible) continue;
      const badgeHeight = badge.offsetHeight || 15;
      const left = Math.min(rect.right - OVERLAP_X, width - badge.offsetWidth - 2);
      const top = Math.max(0, rect.top - badgeHeight * RAISE);
      badge.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    }
  }

  function schedulePlace() {
    if (!frame) frame = requestAnimationFrame(place);
  }

  function show() {
    if (layer) return;
    const { overlay, annotate } = MarginOverlay;
    const shadow = overlay.overlayRoot();
    overlay.addOverlayStyle('moe-peek-style', STYLES);
    layer = document.createElement('div');
    layer.className = 'peek';
    badges = annotate.allAnnotations().map((annotation) => ({ annotation, badge: makeBadge(annotation) }));
    layer.append(...badges.map((b) => b.badge));
    shadow.append(layer);
    place();
    shownAt = performance.now();
    if (currentSettings().peekKey === 'Alt' && isFirefox()) window.addEventListener('wheel', onWheel, { passive: false, capture: true });
    window.addEventListener('scroll', schedulePlace, { passive: true, capture: true });
    window.addEventListener('resize', schedulePlace, { passive: true });
  }

  function hide() {
    if (!layer) return;
    cancelAnimationFrame(frame);
    frame = 0;
    layer.remove();
    layer = null;
    badges = [];
    window.removeEventListener('wheel', onWheel, { capture: true });
    window.removeEventListener('scroll', schedulePlace, { capture: true });
    window.removeEventListener('resize', schedulePlace);
  }

  // ---------------------------------------------------------------- scrolling

  function isFirefox() {
    return navigator.userAgent.includes('Firefox/');
  }

  /**
   * The closest element around `start` that can scroll this way, or the page.
   * @param {EventTarget | null} start
   * @param {number} deltaY
   * @returns {Element}
   */
  function scrollerFor(start, deltaY) {
    for (let element = start instanceof Element ? start : null; element && element !== document.body; element = element.parentElement) {
      const room = deltaY > 0 ? element.scrollHeight - element.clientHeight - element.scrollTop > 1 : element.scrollTop > 0;
      if (room && /auto|scroll/.test(getComputedStyle(element).overflowY)) return element;
    }
    return document.scrollingElement ?? document.documentElement;
  }

  /**
   * In Firefox, Alt and the mouse wheel mean "back" and "forward". Someone who
   * holds Alt to peek wants to scroll, so this scrolls instead.
   * @param {WheelEvent} event
   */
  function onWheel(event) {
    if (!event.altKey || event.ctrlKey || event.shiftKey || !event.cancelable) return;
    event.preventDefault();
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE_PX : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? window.innerHeight : 1;
    scrollerFor(event.target, event.deltaY).scrollBy(event.deltaX * unit, event.deltaY * unit);
  }

  // ---------------------------------------------------------------- keys

  /** @param {KeyboardEvent} event */
  function onKeyDown(event) {
    if (event.key === currentSettings().peekKey) {
      if (!event.repeat && !isTyping(event.target)) show();
    } else {
      // Another key while holding it: that's a shortcut (Alt+Shift+M, Alt+Tab, …), not a peek.
      hide();
    }
  }

  /** @param {KeyboardEvent} event */
  function onKeyUp(event) {
    if (event.key !== currentSettings().peekKey) return;
    // Letting go of Alt would open the browser's menu bar after every peek.
    if (event.key === 'Alt' && isShowing() && performance.now() - shownAt > TAP_MS) event.preventDefault();
    hide();
  }

  function onVisibilityChange() {
    if (document.hidden) hide();
  }

  /**
   * @param {() => Settings} getSettings  Read on every key press, so setting changes apply at once.
   */
  function start(getSettings) {
    if (running) return;
    running = true;
    currentSettings = getSettings;
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  function stop() {
    if (!running) return;
    running = false;
    hide();
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('blur', hide);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  }

  /** @returns {boolean} */
  function isShowing() {
    return layer !== null;
  }

  const api = { start, stop, show, hide, isShowing };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.peek = api;
  }
})(globalThis);
