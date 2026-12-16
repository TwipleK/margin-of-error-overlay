// @ts-check
/**
 * Taught rules on the page: turning the two elements a user clicked into a
 * rule that finds every similar pair, and applying stored rules (the first
 * detection strategy, before tables and proximity).
 *
 * Selectors never use generated class names (see keywords.isUnstableClassName),
 * and paths inside a row use element positions, which survive restyling.
 */

/**
 * @typedef {object} RuleShape  The page-structure half of a rule.
 * @property {string} rowSelector
 * @property {string} valuePath
 * @property {string} nPath
 */

/**
 * @typedef {object} RulePair  One value + game count found by a rule.
 * @property {Element} row
 * @property {Element} valueElement  Where the number is.
 * @property {Element} sampleElement
 * @property {NumberToken} token
 * @property {NumberToken} count
 * @property {TextPosition} position
 * @property {string} lang
 */

(function (root) {
  'use strict';

  /** How far up the row selector reaches to stay specific without depending on the whole page. */
  const MAX_ANCESTOR_STEPS = 4;

  // ---------------------------------------------------------------- deriving

  /**
   * @param {string} id
   * @returns {boolean}  Ids that look hand-written, not generated (":r1:", "ember123").
   */
  function isStableId(id) {
    return /^[A-Za-z][\w-]*$/.test(id) && !/\d{3,}/.test(id) && !MarginOverlay.keywords.isUnstableClassName(id);
  }

  /**
   * Same tag and same number of children: what rows of one table look like,
   * even when some have extra classes ("odd", "selected").
   * @param {Element} a
   * @param {Element} b
   */
  function isSimilar(a, b) {
    return a.tagName === b.tagName && a.childElementCount === b.childElementCount;
  }

  /**
   * @param {Element} element
   * @returns {Element[]}  The element and its similar siblings.
   */
  function similarGroup(element) {
    const parent = element.parentElement;
    if (!parent) return [element];
    return [...parent.children].filter((child) => isSimilar(child, element));
  }

  /**
   * "tag.class1.class2" with only the stable classes every element in the group has.
   * @param {Element[]} group
   * @returns {string}
   */
  function stepFor(group) {
    const { keywords } = MarginOverlay;
    const [first] = group;
    const shared = keywords
      .stableClassNames([...first.classList])
      .filter((name) => group.every((element) => element.classList.contains(name)));
    return first.localName + shared.map((name) => '.' + CSS.escape(name)).join('');
  }

  /**
   * A selector for the row and every row like it.
   * @param {Element} row
   * @returns {string}
   */
  function rowSelectorFor(row) {
    const steps = [stepFor(similarGroup(row))];
    let element = row.parentElement;
    for (let i = 0; element && i < MAX_ANCESTOR_STEPS && element !== element.ownerDocument.body; i++) {
      if (element.id && isStableId(element.id)) {
        steps.unshift('#' + CSS.escape(element.id));
        break;
      }
      steps.unshift(stepFor([element]));
      element = element.parentElement;
    }
    return steps.join(' > ');
  }

  /**
   * ":scope > td:nth-of-type(3) > span:nth-of-type(1)" from the row down to the element.
   * @param {Element} row
   * @param {Element} target
   * @returns {string}
   */
  function pathFrom(row, target) {
    const steps = [];
    for (let element = target; element && element !== row; element = /** @type {Element} */ (element.parentElement)) {
      const parent = element.parentElement;
      if (!parent) break;
      const sameTag = [...parent.children].filter((child) => child.localName === element.localName);
      steps.unshift(`${element.localName}:nth-of-type(${sameTag.indexOf(element) + 1})`);
    }
    return [':scope', ...steps].join(' > ');
  }

  /**
   * The row both elements belong to: their nearest common ancestor that repeats
   * (has similar siblings). For a one-off card, the common ancestor itself.
   * @param {Element} value
   * @param {Element} sample
   * @returns {Element | null}
   */
  function rowOf(value, sample) {
    let common = /** @type {Element | null} */ (value.parentElement);
    while (common && !common.contains(sample)) common = common.parentElement;
    if (!common) return null;
    const body = value.ownerDocument.body;
    for (let element = /** @type {Element | null} */ (common); element && element !== body; element = element.parentElement) {
      if (similarGroup(element).length >= 2) return element;
    }
    return common === body ? null : common;
  }

  /**
   * Turns the two picked elements into selectors that find all similar pairs.
   * @param {Element} value
   * @param {Element} sample
   * @returns {RuleShape | null}
   */
  function deriveShape(value, sample) {
    const row = rowOf(value, sample);
    if (!row) return null;
    return { rowSelector: rowSelectorFor(row), valuePath: pathFrom(row, value), nPath: pathFrom(row, sample) };
  }

  // ---------------------------------------------------------------- applying

  /**
   * @param {Element} scope
   * @param {string} selector
   * @returns {Element[]}  Empty for a selector the browser rejects (a damaged import).
   */
  function safeQueryAll(scope, selector) {
    try {
      return [...scope.querySelectorAll(selector)];
    } catch {
      return [];
    }
  }

  /**
   * @param {Element} row
   * @param {string} path
   * @returns {Element | null}
   */
  function safeQuery(row, path) {
    try {
      return row.querySelector(path);
    } catch {
      return null;
    }
  }

  /**
   * Every value + count pair a rule finds inside the scope.
   * @param {RuleShape} shape
   * @param {Element} scope
   * @returns {RulePair[]}
   */
  function pairsFor(shape, scope) {
    const { parse, text, noise } = MarginOverlay;
    /** @type {RulePair[]} */
    const pairs = [];
    const rows = safeQueryAll(scope.ownerDocument.body, shape.rowSelector).filter((row) => scope.contains(row) || row.contains(scope));
    for (const row of rows) {
      const valueCell = safeQuery(row, shape.valuePath);
      const sampleCell = safeQuery(row, shape.nPath);
      if (!valueCell || !sampleCell || valueCell === sampleCell || noise.isExcludedElement(valueCell)) continue;
      const lang = text.langOf(valueCell);
      const token = parse.parseMetricValue(text.textOf(valueCell), { lang });
      const count = parse.parseCount(text.textOf(sampleCell), { lang });
      if (!token || !count) continue;
      const position = text.positionOf(valueCell, token.start, token.end);
      const valueElement = position && text.containingElement(position);
      if (!position || !valueElement) continue;
      pairs.push({ row, valueElement, sampleElement: sampleCell, token, count, position, lang });
    }
    return pairs;
  }

  /**
   * Candidates from the stored rules that apply to this page.
   * @param {Element} scope
   * @param {{ settings: Settings, rules?: Rule[] }} options
   * @returns {Candidate[]}
   */
  function findCandidates(scope, options) {
    /** @type {Candidate[]} */
    const candidates = [];
    for (const rule of options.rules ?? []) {
      for (const pair of pairsFor(rule, scope)) {
        candidates.push({
          strategy: 'rule',
          valueElement: pair.valueElement,
          position: pair.position,
          token: pair.token,
          n: pair.count.value,
          nApproximate: pair.count.approximate,
          sampleElement: pair.sampleElement,
          container: pair.row.parentElement ?? pair.row,
          metric: { ...rule.metric },
          confidence: 1,
          lang: pair.lang,
        });
      }
    }
    return candidates;
  }

  const api = { deriveShape, pairsFor, findCandidates, rowOf, rowSelectorFor, pathFrom };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.taught = api;
  }
})(globalThis);
