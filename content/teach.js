// @ts-check
/**
 * Teach mode: the user clicks a value, then its number of games, then says what
 * the value is. The result is a rule that finds every similar pair on the site.
 *
 * Everything is drawn in the overlay's Shadow DOM: a banner at the top and
 * outline rectangles over the page. While picking, clicks are caught in the
 * capture phase so the site doesn't follow links or open menus.
 */
(function (root) {
  'use strict';

  /** @type {typeof import('../shared/i18n.js').t} */
  const t = (key, ...values) => MarginOverlay.i18n.t(key, ...values);

  /** Text longer than this is a whole block, not a value someone would pick. */
  const MAX_PICK_TEXT = 40;
  const MAX_OUTLINES = 400;
  /** Page events stopped while picking, so a click on a link or row does nothing else. */
  const BLOCKED_EVENTS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'auxclick'];

  const STYLES = `
    .teach {
      --bg: rgba(22, 24, 29, .97);
      --text: #e8e9ec;
      --muted: #9aa0aa;
      --line: rgba(255, 255, 255, .1);
      --field: #22252b;
      --accent: #7ea6f2;
      position: fixed;
      /* At the bottom: the top of a stats page is usually the table header people need to see. */
      bottom: 12px;
      z-index: 1;
      left: 50%;
      transform: translateX(-50%);
      width: min(520px, calc(100vw - 24px));
      box-sizing: border-box;
      padding: 12px 14px;
      color: var(--text);
      background: var(--bg);
      border: 1px solid var(--line);
      border-radius: 10px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, .3);
      font: 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      font-variant-numeric: tabular-nums;
      pointer-events: auto;
    }
    .teach.light {
      --bg: rgba(255, 255, 255, .98);
      --text: #1b1d22;
      --muted: #6b7079;
      --line: rgba(0, 0, 0, .1);
      --field: #f2f3f5;
      --accent: #3b6fd8;
      box-shadow: 0 8px 24px rgba(0, 0, 0, .14);
    }
    .head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .step { font-weight: 600; }
    .message { margin: 6px 0 0; color: #e3a464; }
    .teach.light .message { color: #b26516; }
    .message:empty { display: none; }
    form { display: grid; grid-template-columns: auto 1fr; gap: 8px 12px; align-items: center; margin-top: 10px; }
    label { color: var(--muted); }
    input, select {
      box-sizing: border-box;
      min-width: 0;
      padding: 4px 8px;
      border: 1px solid var(--line);
      border-radius: 6px;
      font: inherit;
      color: var(--text);
      background: var(--field);
    }
    .inline { display: flex; gap: 8px; align-items: center; }
    .inline input { width: 90px; }
    .found { grid-column: 1 / -1; margin: 2px 0 0; }
    .actions { grid-column: 1 / -1; display: flex; gap: 8px; justify-content: flex-end; }
    button {
      padding: 5px 12px;
      border: 1px solid var(--line);
      border-radius: 7px;
      font: inherit;
      color: var(--text);
      background: var(--field);
      cursor: pointer;
    }
    button.primary { color: var(--bg); background: var(--text); border-color: var(--text); font-weight: 600; }
    button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .outline {
      position: fixed;
      top: 0;
      left: 0;
      box-sizing: border-box;
      border: 2px solid #4c8dff;
      border-radius: 3px;
      pointer-events: none;
    }
    .outline.sample { border-style: dashed; }
    .outline.hover { border-color: #4c8dff; background: rgba(76, 141, 255, .12); }
  `;

  /**
   * @typedef {object} TeachState
   * @property {'value' | 'sample' | 'form'} step
   * @property {Element | null} value
   * @property {Element | null} sample
   * @property {import('./detect/taught.js').RuleShape | null} shape
   * @property {import('./detect/taught.js').RulePair[]} pairs
   * @property {Rule | null} editing  The stored rule being edited, if any.
   * @property {() => void} onDone
   */

  /** @type {TeachState | null} */
  let state = null;
  /** @type {HTMLElement | null} */
  let banner = null;
  /** @type {HTMLElement | null} */
  let outlineLayer = null;
  /** @type {{ element: Element, box: HTMLElement }[]} */
  let outlines = [];
  /** @type {HTMLElement | null} */
  let hoverBox = null;
  let frame = 0;

  // ---------------------------------------------------------------- small helpers

  /**
   * @param {string} tag
   * @param {Record<string, string>} [attributes]
   * @param {string} [text]
   * @returns {HTMLElement}
   */
  function make(tag, attributes = {}, text) {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    if (text !== undefined) element.textContent = text;
    return element;
  }

  /**
   * True if `parent` holds a number that isn't part of `element`, for example the
   * games below a win rate. A number split in two ("52" and ".4%") counts as one.
   * @param {Element} parent
   * @param {Element} element
   */
  function addsAnotherNumber(parent, element) {
    const { text } = MarginOverlay;
    const isDecimalPart = (/** @type {string} */ s) => /^\s*[.,]\d/.test(s);
    if (isDecimalPart(text.textOf(element))) return false;
    return text.textChunks(parent).some(({ node }) => !element.contains(node) && /\d/.test(node.data) && !isDecimalPart(node.data));
  }

  /**
   * What lies under the mouse. If a see-through link or button covers a table
   * row, that's the cell below it.
   * @param {MouseEvent} event
   * @returns {EventTarget | null}
   */
  function targetOf(event) {
    const { text, overlay } = MarginOverlay;
    const holdsShortNumber = (/** @type {Element} */ element) => {
      // Large blocks are ruled out by their raw length: this runs while the mouse moves.
      if ((element.textContent?.length ?? 0) > 400) return false;
      const content = text.textOf(element).trim();
      return content.length <= MAX_PICK_TEXT && /\d/.test(content);
    };
    if (event.target instanceof Element && holdsShortNumber(event.target)) return event.target;
    return overlay.visibleElementAt(event.clientX, event.clientY, holdsShortNumber) ?? event.target;
  }

  /**
   * The element someone meant when clicking: the nearest one with a short text that holds a digit.
   * @param {EventTarget | null} target
   * @returns {Element | null}
   */
  function pickTarget(target) {
    const { text } = MarginOverlay;
    let element = target instanceof Element ? target : null;
    for (let level = 0; element && level < 4; level++, element = element.parentElement) {
      const content = text.textOf(element).trim();
      if (content.length <= MAX_PICK_TEXT && /\d/.test(content)) break;
    }
    if (!element) return null;
    // "<span>52.4</span>%": climb to the element that also holds the unit or sign.
    for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      const content = text.textOf(parent).trim();
      if (content.length > 16 || /\p{L}/u.test(content.replace(/[kKmM]\b/g, ''))) break;
      if (addsAnotherNumber(parent, element)) break;
      element = parent;
    }
    return element;
  }

  // ---------------------------------------------------------------- outlines

  /**
   * @param {Element} element
   * @param {HTMLElement} box
   */
  function placeBox(element, box) {
    const rect = element.getBoundingClientRect();
    box.hidden = rect.width === 0 && rect.height === 0;
    box.style.transform = `translate(${Math.round(rect.left - 3)}px, ${Math.round(rect.top - 3)}px)`;
    box.style.width = `${Math.round(rect.width + 6)}px`;
    box.style.height = `${Math.round(rect.height + 6)}px`;
  }

  function placeAll() {
    frame = 0;
    for (const { element, box } of outlines) placeBox(element, box);
  }

  function schedulePlace() {
    if (!frame) frame = requestAnimationFrame(placeAll);
  }

  /** @param {{ element: Element, kind: 'value' | 'sample' }[]} items */
  function showOutlines(items) {
    clearOutlines();
    if (!outlineLayer) return;
    outlines = items.slice(0, MAX_OUTLINES).map(({ element, kind }) => {
      const box = make('div', { class: `outline ${kind}` });
      outlineLayer?.append(box);
      return { element, box };
    });
    placeAll();
  }

  function clearOutlines() {
    for (const { box } of outlines) box.remove();
    outlines = [];
  }

  /** @param {Element | null} element */
  function showHover(element) {
    if (!hoverBox || !outlineLayer) return;
    if (!element) {
      hoverBox.hidden = true;
      return;
    }
    placeBox(element, hoverBox);
  }

  // ---------------------------------------------------------------- banner

  /**
   * @param {string} stepText
   * @param {Node[]} [body]
   */
  function renderBanner(stepText, body = []) {
    if (!banner) return;
    const cancel = make('button', { type: 'button', title: 'Esc' }, t('cancel'));
    cancel.addEventListener('click', () => cancel_());
    const head = make('div', { class: 'head' });
    head.append(make('span', { class: 'step' }, stepText), cancel);
    banner.replaceChildren(head, make('p', { class: 'message', role: 'status' }), ...body);
  }

  /** @param {string} text */
  function say(text) {
    const message = banner?.querySelector('.message');
    if (message) message.textContent = text;
  }

  function renderPickStep() {
    if (!state) return;
    if (state.step === 'value') renderBanner(t('teachStep1'));
    else renderBanner(t('teachStep2'));
  }

  // ---------------------------------------------------------------- the metric form

  /**
   * The column header or nearby label of the picked value, to prefill the name.
   * @param {Element} value
   * @returns {string}
   */
  function labelFor(value) {
    const { text } = MarginOverlay;
    const clean = (/** @type {string} */ s) => s.replace(/\s+/g, ' ').trim().slice(0, 40);

    const column = MarginOverlay.tables.columnLabelOf(value);
    if (column) {
      // "Win %" with the title "Win Probability Added": the title says what it really is.
      return clean(MarginOverlay.keywords.classifyHeader(column.text, column.hint).excluded && column.hint ? column.hint : column.text || column.hint);
    }

    // Pseudo-table: the first similar row without digits is the header.
    const row = state?.pairs[0]?.row;
    if (row?.parentElement && state?.shape) {
      const header = [...row.parentElement.children].find((child) => child !== row && !/\d/.test(text.textOf(child)) && child.childElementCount === row.childElementCount);
      const target = header?.querySelector(state.shape.valuePath.replace(/^:scope > /, ''));
      if (target) return clean(text.textOf(target));
    }

    // A card: the nearest short text before the value.
    for (let element = value; element && element !== document.body; element = /** @type {Element} */ (element.parentElement)) {
      const previous = element.previousElementSibling;
      const label = previous && clean(text.textOf(previous));
      if (label && !/\d/.test(label) && label.length <= 30) return label;
    }
    return '';
  }

  /**
   * Preselections for the form, from the label and what the matched values look like.
   * Without a label, only values around 50 count as win rates: comparing a WPA or
   * a pick rate with 50% would be wrong, comparing with nothing never is.
   * @param {import('./detect/taught.js').RulePair[]} pairs
   * @param {string} label  Empty if the page doesn't name the value.
   * @returns {{ valueType: 'rate' | 'change', reference: 'none' | '0' | '50', scale: 'percent' | 'fraction' }}
   */
  function guessMetric(pairs, label) {
    const { keywords } = MarginOverlay;
    const values = pairs.map((p) => p.token.value);
    const fractionLike = pairs.length > 0 && pairs.every((p) => Math.abs(p.token.value) <= 1 && p.token.decimals >= 3);
    const scale = fractionLike ? 'fraction' : 'percent';

    const smallWithNegatives = values.length > 0 && values.every((v) => Math.abs(v) <= 10) && values.some((v) => v < 0);
    if (pairs[0]?.token.signed || smallWithNegatives || keywords.looksLikeChange(label)) return { valueType: 'change', reference: '0', scale };

    const middle = [...values].sort((x, y) => x - y)[values.length >> 1] * (fractionLike ? 100 : 1);
    const isWinRate = label ? keywords.looksLikeWinRate(label) : middle >= 30 && middle <= 70;
    return { valueType: 'rate', reference: isWinRate ? '50' : 'none', scale };
  }

  /**
   * @param {HTMLSelectElement} select
   * @param {[string, string][]} options  value, label
   * @param {string} selected
   */
  function fillSelect(select, options, selected) {
    select.replaceChildren(
      ...options.map(([value, label]) => {
        const option = /** @type {HTMLOptionElement} */ (make('option', { value }, label));
        option.selected = value === selected;
        return option;
      })
    );
  }

  /**
   * The metric the form currently describes, or an error message.
   * @param {Record<string, HTMLInputElement | HTMLSelectElement>} fields
   * @returns {Metric | string}
   */
  function readMetric(fields) {
    const name = fields.name.value.trim();
    if (!name) return t('teachNeedsName');
    const valueType = /** @type {'rate' | 'change'} */ (fields.type.value);
    const scale = /** @type {'percent' | 'fraction'} */ (fields.scale.value);
    /** @type {number | null} */
    let reference = null;
    if (fields.reference.value === '0') reference = 0;
    else if (fields.reference.value === '50') reference = 0.5;
    else if (fields.reference.value === 'custom') {
      const typed = Number(fields.custom.value.replace(',', '.'));
      if (fields.custom.value.trim() === '' || !Number.isFinite(typed)) return t('teachNeedsNumber');
      reference = MarginOverlay.stats.toFraction(typed, scale);
    }
    const metric = MarginOverlay.rules.validMetric({ name, valueType, reference, scale });
    return metric ?? t('teachBadReference');
  }

  /**
   * Shows the real tooltip on the first matched value, for the current form state.
   * @param {Metric} metric
   * @returns {{ valid: number, invalid: number }}
   */
  function preview(metric) {
    const { stats, tooltip, format } = MarginOverlay;
    let valid = 0;
    let invalid = 0;
    /** @type {Annotation | null} */
    let first = null;
    for (const pair of state?.pairs ?? []) {
      try {
        const analysis = stats.analyze({ value: stats.toFraction(pair.token.value, metric.scale), n: pair.count.value, metric, confidence: settings().confidence, minSample: settings().minSample });
        valid++;
        if (!first) {
          const range = document.createRange();
          range.setStart(pair.position.startNode, pair.position.startOffset);
          range.setEnd(pair.position.endNode, pair.position.endOffset);
          /** @type {Candidate} */
          const candidate = {
            strategy: 'rule',
            valueElement: pair.valueElement,
            position: pair.position,
            token: pair.token,
            n: pair.count.value,
            nApproximate: pair.count.approximate,
            sampleElement: pair.sampleElement,
            container: pair.row,
            metric,
            confidence: 1,
            lang: pair.lang,
          };
          const notation = {
            lang: pair.lang,
            percent: pair.token.kind === 'percent' || pair.token.kind === 'delta',
            signed: metric.valueType === 'change',
            decimals: format.displayDecimals(metric.scale, pair.token.decimals, settings().decimals),
          };
          first = { candidate, range, analysis, notation, tier: 'ok' };
        }
      } catch {
        invalid++;
      }
    }
    if (first) {
      const rects = first.range.getClientRects();
      const rect = rects[0] ?? first.candidate.valueElement.getBoundingClientRect();
      tooltip.show(first, rect, 'detailed');
    } else {
      tooltip.hide();
    }
    return { valid, invalid };
  }

  /** @type {() => Settings} */
  let settings = () => /** @type {Settings} */ (/** @type {unknown} */ ({ confidence: 95 }));

  function renderForm() {
    if (!state) return;
    const editing = state.editing;
    const value = state.value ?? state.pairs[0]?.valueElement;
    const label = editing?.metric.name ?? (value ? labelFor(value) : '');
    const guess = guessMetric(state.pairs, label);
    const defaultName = guess.valueType === 'change' ? 'defaultChangeName' : guess.reference === '50' ? 'defaultMetricName' : 'defaultValueName';
    const name = label || t(defaultName);

    const form = /** @type {HTMLFormElement} */ (make('form'));
    const fields = {
      name: /** @type {HTMLInputElement} */ (make('input', { id: 'moe-name', type: 'text', maxlength: '60', value: name })),
      type: /** @type {HTMLSelectElement} */ (make('select', { id: 'moe-type' })),
      reference: /** @type {HTMLSelectElement} */ (make('select', { id: 'moe-reference' })),
      custom: /** @type {HTMLInputElement} */ (make('input', { id: 'moe-custom', type: 'text', inputmode: 'decimal', 'aria-label': t('teachCustomLabel') })),
      scale: /** @type {HTMLSelectElement} */ (make('select', { id: 'moe-scale' })),
      scope: /** @type {HTMLSelectElement} */ (make('select', { id: 'moe-scope' })),
    };

    const metric = editing?.metric;
    const startType = metric?.valueType ?? guess.valueType;
    const startScale = metric?.scale ?? guess.scale;
    /** @type {string} */
    let startReference = guess.reference;
    if (metric) {
      if (metric.reference === null) startReference = 'none';
      else if (metric.reference === 0 && metric.valueType === 'change') startReference = '0';
      else if (metric.reference === 0.5 && metric.valueType === 'rate') startReference = '50';
      else {
        startReference = 'custom';
        fields.custom.value = String(MarginOverlay.stats.fromFraction(metric.reference, metric.scale));
      }
    }

    fillSelect(fields.type, [['rate', t('teachTypeRate')], ['change', t('teachTypeChange')]], startType);
    fillSelect(fields.scale, [['percent', t('teachScalePercent')], ['fraction', t('teachScaleFraction')]], startScale);
    const pagePattern = MarginOverlay.rules.pathPatternFor(location.pathname);
    fillSelect(
      fields.scope,
      [[pagePattern, t('teachScopePage')], [MarginOverlay.rules.WHOLE_SITE, t('teachScopeSite')]],
      editing ? (editing.pathPattern === MarginOverlay.rules.WHOLE_SITE ? MarginOverlay.rules.WHOLE_SITE : pagePattern) : pagePattern
    );
    if (editing && editing.pathPattern !== MarginOverlay.rules.WHOLE_SITE && editing.pathPattern !== pagePattern) {
      fields.scope.prepend(/** @type {HTMLOptionElement} */ (make('option', { value: editing.pathPattern }, editing.pathPattern)));
      fields.scope.value = editing.pathPattern;
    }

    const referenceOptions = () =>
      /** @type {[string, string][]} */ (
        fields.type.value === 'change'
          ? [['none', t('nothing')], ['0', '0'], ['custom', t('teachAnotherNumber')]]
          : [['none', t('nothing')], ['50', '50%'], ['custom', t('teachAnotherNumber')]]
      );
    fillSelect(fields.reference, referenceOptions(), startReference);

    const found = make('p', { class: 'found' });
    const save = make('button', { type: 'submit', class: 'primary' }, t(editing ? 'teachSaveChanges' : 'teachSave'));
    const again = make('button', { type: 'button' }, t('teachTryAgain'));
    again.addEventListener('click', () => restartPicking());
    const actions = make('div', { class: 'actions' });
    actions.append(again, save);

    const customRow = make('span', { class: 'inline' });
    customRow.append(fields.reference, fields.custom);

    /** @param {string} text @param {HTMLElement} control */
    const row = (text, control) => {
      const label = make('label', { for: control.id || control.querySelector('select, input')?.id || '' }, text);
      form.append(label, control);
    };
    row(t('teachName'), fields.name);
    row(t('teachType'), fields.type);
    row(t('teachCompare'), customRow);
    row(t('teachScale'), fields.scale);
    row(t('teachScope'), fields.scope);
    form.append(found, actions);

    const update = () => {
      fields.custom.hidden = fields.reference.value !== 'custom';
      const result = readMetric(fields);
      if (typeof result === 'string') {
        say(result);
        MarginOverlay.tooltip.hide();
        return;
      }
      say('');
      const { valid, invalid } = preview(result);
      found.textContent = MarginOverlay.i18n.plural('teachFound', valid) + (invalid ? ` ${t('teachUnusable', invalid)}` : '');
    };

    fields.type.addEventListener('change', () => {
      const current = fields.reference.value;
      fillSelect(fields.reference, referenceOptions(), current === 'custom' ? 'custom' : fields.type.value === 'change' ? '0' : MarginOverlay.keywords.looksLikeWinRate(fields.name.value) ? '50' : 'none');
      update();
    });
    for (const field of [fields.name, fields.reference, fields.custom, fields.scale]) {
      field.addEventListener('input', update);
      field.addEventListener('change', update);
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const result = readMetric(fields);
      if (typeof result === 'string') {
        say(result);
        return;
      }
      saveRule(result, fields.scope.value);
    });

    renderBanner(editing ? t('teachEditing', editing.metric.name) : t('teachStep3'), [form]);
    fields.custom.hidden = startReference !== 'custom';
    update();
    fields.name.focus();
    fields.name.select();
  }

  // ---------------------------------------------------------------- steps

  /**
   * @param {Metric} metric
   * @param {string} pathPattern
   */
  async function saveRule(metric, pathPattern) {
    if (!state?.shape) return;
    const { rules } = MarginOverlay;
    const editing = state.editing;
    /** @type {Rule} */
    const rule = {
      id: editing?.id ?? rules.newRuleId(),
      hostname: location.hostname,
      pathPattern,
      rowSelector: state.shape.rowSelector,
      valuePath: state.shape.valuePath,
      nPath: state.shape.nPath,
      metric,
      createdAt: editing?.createdAt ?? Date.now(),
      version: 1,
    };
    try {
      await rules.putRule(rule);
    } catch (error) {
      say(t('teachCouldntSave', error instanceof Error ? error.message : String(error)));
      return;
    }
    const onDone = state.onDone;
    finish();
    onDone();
  }

  function restartPicking() {
    if (!state) return;
    MarginOverlay.tooltip.hide();
    clearOutlines();
    state.step = 'value';
    state.value = null;
    state.sample = null;
    state.shape = null;
    state.pairs = [];
    renderPickStep();
    addPickListeners();
  }

  /** @param {Element} element */
  function pickValue(element) {
    if (!state) return;
    const { parse, text } = MarginOverlay;
    if (!parse.parseMetricValue(text.textOf(element), { lang: text.langOf(element) })) {
      say(t('teachNoNumberThere'));
      return;
    }
    state.value = element;
    state.step = 'sample';
    renderPickStep();
    showOutlines([{ element, kind: 'value' }]);
  }

  /** @param {Element} element */
  function pickSample(element) {
    if (!state?.value) return;
    const { parse, text, taught } = MarginOverlay;
    if (element === state.value || element.contains(state.value) || state.value.contains(element)) {
      say(t('teachNotTheValue'));
      return;
    }
    if (!parse.parseCount(text.textOf(element), { lang: text.langOf(element) })) {
      say(t('teachNotACount'));
      return;
    }
    const shape = taught.deriveShape(state.value, element);
    const pairs = shape ? taught.pairsFor(shape, document.body) : [];
    if (!shape || pairs.length === 0) {
      say(t('teachNoRows'));
      return;
    }
    state.sample = element;
    state.shape = shape;
    state.pairs = pairs;
    state.step = 'form';
    removePickListeners();
    showHover(null);
    showOutlines(pairs.flatMap((pair) => [
      { element: pair.valueElement, kind: /** @type {const} */ ('value') },
      { element: pair.sampleElement, kind: /** @type {const} */ ('sample') },
    ]));
    renderForm();
  }

  // ---------------------------------------------------------------- page listeners

  /** @param {Event} event */
  function block(event) {
    if (MarginOverlay.overlay.isOverlayEvent(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    if (event.type !== 'click' || !state) return;
    const element = pickTarget(targetOf(/** @type {MouseEvent} */ (event)));
    if (!element) {
      say(t('teachNoNumberThere'));
      return;
    }
    if (state.step === 'value') pickValue(element);
    else if (state.step === 'sample') pickSample(element);
  }

  /** @param {PointerEvent} event */
  function onHover(event) {
    if (MarginOverlay.overlay.isOverlayEvent(event)) {
      showHover(null);
      return;
    }
    showHover(pickTarget(targetOf(event)));
  }

  /** @param {KeyboardEvent} event */
  function onKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel_();
    }
  }

  function addPickListeners() {
    for (const type of BLOCKED_EVENTS) window.addEventListener(type, block, true);
    window.addEventListener('pointermove', onHover, { capture: true, passive: true });
  }

  function removePickListeners() {
    for (const type of BLOCKED_EVENTS) window.removeEventListener(type, block, true);
    window.removeEventListener('pointermove', onHover, { capture: true });
  }

  // ---------------------------------------------------------------- lifecycle

  /**
   * Starts teach mode, or edits a stored rule (skipping the clicks).
   * @param {{ editRuleId?: string, onDone: () => void, settings?: () => Settings }} options
   */
  async function start(options) {
    if (state) finish();
    if (options.settings) settings = options.settings;
    const { overlay, tooltip, peek, rules, taught } = MarginOverlay;
    peek.hide();
    tooltip.hide();
    const shadow = overlay.overlayRoot();
    overlay.addOverlayStyle('moe-teach-style', STYLES);

    outlineLayer = make('div');
    hoverBox = make('div', { class: 'outline hover' });
    hoverBox.hidden = true;
    outlineLayer.append(hoverBox);
    banner = make('div', { class: `teach ${tooltip.detectTheme(document.body)}`, role: 'dialog', 'aria-label': t('teachDialog') });
    // Typing in the banner must not trigger the site's keyboard shortcuts.
    for (const type of ['keydown', 'keyup', 'keypress']) banner.addEventListener(type, (event) => event.stopPropagation());
    shadow.append(outlineLayer, banner);

    state = { step: 'value', value: null, sample: null, shape: null, pairs: [], editing: null, onDone: options.onDone };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', schedulePlace, { capture: true, passive: true });
    window.addEventListener('resize', schedulePlace, { passive: true });

    if (options.editRuleId) {
      const rule = (await rules.loadRules()).find((r) => r.id === options.editRuleId);
      if (rule) {
        state.editing = rule;
        state.shape = { rowSelector: rule.rowSelector, valuePath: rule.valuePath, nPath: rule.nPath };
        state.pairs = taught.pairsFor(state.shape, document.body);
        state.step = 'form';
        showOutlines(state.pairs.flatMap((pair) => [
          { element: pair.valueElement, kind: /** @type {const} */ ('value') },
          { element: pair.sampleElement, kind: /** @type {const} */ ('sample') },
        ]));
        renderForm();
        if (state.pairs.length === 0) say(t('teachFindsNothing'));
        return;
      }
    }
    renderPickStep();
    addPickListeners();
  }

  /** Removes the banner, outlines and listeners. */
  function finish() {
    removePickListeners();
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('scroll', schedulePlace, { capture: true });
    window.removeEventListener('resize', schedulePlace);
    cancelAnimationFrame(frame);
    frame = 0;
    clearOutlines();
    banner?.remove();
    outlineLayer?.remove();
    banner = outlineLayer = hoverBox = null;
    state = null;
    MarginOverlay.tooltip.hide();
  }

  function cancel_() {
    if (!state) return;
    finish();
  }

  /** @returns {boolean} */
  function isActive() {
    return state !== null;
  }

  const api = { start, cancel: cancel_, isActive, guessMetric, labelFor };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.teach = api;
  }
})(globalThis);
