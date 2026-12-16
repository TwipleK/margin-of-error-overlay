// @ts-check
/**
 * The proximity strategy: a win rate and its game count written near each
 * other outside a table, as in cards like "Win Rate 51.2% · Games 123,456" or
 * "51.2% WR (1,024 games)".
 *
 * For each percentage, the nearest small ancestor (≤ 4 levels up, < 300
 * characters of text) must contain a win-rate label closer to the percentage
 * than any excluded label (pick rate, ban rate, …), and a count right next to
 * a sample word ("1,234 games", "Games: 1234", "n = 1234"). Tooltips often hide
 * the count in title / aria-label / data-* attributes, so those count too.
 */
(function (root) {
  'use strict';

  const MAX_LEVELS = 4;
  const MAX_CONTAINER_TEXT = 300;
  /** A label further away than this from the percentage doesn't describe it. */
  const MAX_LABEL_DISTANCE = 60;
  /** How far a count may sit from its sample word ("1,234 games", "Games: 1,234"). */
  const COUNT_GAP = 4;
  /** Several percentages in a block make pairing guesswork. */
  const MAX_PERCENTS_IN_CONTAINER = 4;
  const STRONG_CONFIDENCE = 0.85;
  const WEAK_CONFIDENCE = 0.75;
  /** Proximity doesn't look inside tables: the table strategy reads those with their headers. */
  const TABLE_SELECTOR = 'table, [role="table"], [role="grid"], [role="treegrid"], [role="row"]';
  /** Sample words that are safe without a table header; "n", "#" and "count" are too short and common. */
  const SAMPLE_WORDS = ['games', 'matches', 'spiele', 'partien', 'picks', 'played', 'sample size', 'sample'];

  // ---------------------------------------------------------------- labels

  /**
   * @typedef {object} LabelHit
   * @property {number} start
   * @property {number} end
   * @property {'winRate' | 'excluded'} kind
   * @property {number} strength
   */

  /**
   * Every win-rate and excluded label in the text, by position.
   * @param {string} text
   * @returns {LabelHit[]}
   */
  function findLabels(text) {
    const { keywords } = MarginOverlay;
    const lower = text.toLowerCase();
    /** @type {LabelHit[]} */
    const hits = [];
    /**
     * @param {string} word
     * @param {LabelHit['kind']} kind
     * @param {number} strength
     */
    const collect = (word, kind, strength) => {
      for (let at = lower.indexOf(word); at !== -1; at = lower.indexOf(word, at + 1)) {
        const before = lower[at - 1] ?? ' ';
        const after = lower[at + word.length] ?? ' ';
        if (/[\p{L}\p{N}]/u.test(before) || /[\p{L}]/u.test(after)) continue; // whole words only
        hits.push({ start: at, end: at + word.length, kind, strength });
      }
    };
    for (const { word, strength } of keywords.WIN_RATE_KEYWORDS) collect(word, 'winRate', strength);
    for (const word of keywords.EXCLUDE_WORDS) collect(word, 'excluded', 1);
    return hits;
  }

  /**
   * The label nearest to the percentage: before it counts fully, after it a bit less
   * ("51.2% win rate" is common, but "51.2% · Pick rate 12%" belongs to the next number).
   * @param {LabelHit[]} labels
   * @param {number} start
   * @param {number} end
   * @returns {LabelHit | null}
   */
  function nearestLabel(labels, start, end) {
    let best = null;
    let bestDistance = Infinity;
    for (const label of labels) {
      const distance = label.end <= start ? start - label.end : label.start >= end ? (label.start - end) * 1.5 : 0;
      if (distance <= MAX_LABEL_DISTANCE && distance < bestDistance) {
        best = label;
        bestDistance = distance;
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- counts

  /**
   * A game count written next to a sample word in the text.
   * @param {string} text
   * @param {string} lang
   * @returns {NumberToken | null}
   */
  function findSampleCount(text, lang) {
    const { parse } = MarginOverlay;
    const lower = text.toLowerCase();

    for (const word of SAMPLE_WORDS) {
      for (let at = lower.indexOf(word); at !== -1; at = lower.indexOf(word, at + 1)) {
        if (/[\p{L}]/u.test(lower[at - 1] ?? ' ') || /[\p{L}]/u.test(lower[at + word.length] ?? ' ')) continue;

        // "Games: 1,234" / "Games 1.2K"
        const after = text.slice(at + word.length, at + word.length + 24);
        const lead = after.match(/^[\s:= ]*/)?.[0].length ?? 0;
        if (lead <= COUNT_GAP) {
          const count = parse.parseCount(after.slice(lead), { lang });
          if (count && count.start === 0 && count.value >= 1) return count;
        }

        // "1,234 games" / "(1.5K picks)"
        const before = text.slice(Math.max(0, at - 24), at);
        const trail = before.match(/[\s ]*$/)?.[0].length ?? 0;
        if (trail <= COUNT_GAP) {
          const head = before.slice(0, before.length - trail);
          const match = head.match(/[\d][\d.,\s   ]*(?:[kKmM]|Tsd\.?|Mio\.?)?$/);
          if (match) {
            const count = parse.parseCount(match[0].trim(), { lang });
            if (count && count.value >= 1) return count;
          }
        }
      }
    }

    // "n = 1,234"
    const nEquals = text.match(/(?:^|[^\p{L}])n\s*=\s*([\d][\d.,\s ]*[kKmM]?)/u);
    if (nEquals) {
      const count = parse.parseCount(nEquals[1].trim(), { lang });
      if (count && count.value >= 1) return count;
    }
    return null;
  }

  /**
   * Text in tooltip-like attributes of the element and its descendants.
   * @param {Element} element
   * @returns {string}
   */
  function attributeText(element) {
    const parts = [];
    for (const node of [element, ...element.querySelectorAll('[title], [aria-label]')]) {
      for (const attribute of node.attributes) {
        if (attribute.name === 'title' || attribute.name === 'aria-label' || attribute.name.startsWith('data-')) {
          if (!attribute.name.startsWith('data-moe')) parts.push(attribute.value);
        }
      }
    }
    return parts.join(' · ');
  }

  // ---------------------------------------------------------------- percentages

  /** Text in these is never shown; a "%" in a script must not lead the search up to <body>. */
  const INVISIBLE_PARENTS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA']);

  /**
   * Elements whose own text holds a "%", collected once per element.
   * @param {Element} scope
   * @returns {Element[]}
   */
  function elementsWithPercent(scope) {
    const walker = scope.ownerDocument.createTreeWalker(scope, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        (/** @type {Text} */ (node)).data.includes('%') && !INVISIBLE_PARENTS.has(node.parentElement?.tagName ?? '')
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP,
    });
    /** @type {Set<Element>} */
    const found = new Set();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      let element = node.parentElement;
      // "52.4<span>%</span>": the number sits one or two levels up from the "%".
      for (let level = 0; element && level < 2 && !/\d\s*%/.test(MarginOverlay.text.textOf(element)); level++) {
        element = element.parentElement;
      }
      if (element) found.add(element);
    }
    return [...found];
  }

  /**
   * Win rate + game count pairs written near each other outside tables.
   * @param {Element} scope
   * @param {{ settings: Settings }} options
   * @returns {Candidate[]}
   */
  function findCandidates(scope, options) {
    const { parse, text, noise, tables } = MarginOverlay;
    /** @type {Candidate[]} */
    const candidates = [];
    /** @type {Set<Element>} */
    const seen = new Set();

    for (const element of elementsWithPercent(scope)) {
      if (element.closest(TABLE_SELECTOR) || noise.isExcludedElement(element)) continue;
      const elementText = text.textOf(element);
      // A long block isn't a card; pairInContainer would reject it anyway, and
      // mapping every number in it back to the page costs time per number.
      if (elementText.length >= MAX_CONTAINER_TEXT) continue;
      const lang = text.langOf(element);

      for (const token of parse.findNumbers(elementText, { lang })) {
        if (token.kind !== 'percent' && token.kind !== 'delta') continue;
        const metric = tables.metricForToken(token, options.settings);
        if (!metric) continue;
        const position = text.positionOf(element, token.start, token.end);
        const valueElement = position && text.containingElement(position);
        if (!position || !valueElement || seen.has(valueElement)) continue;

        const match = pairInContainer(element, position, token.raw.length, lang);
        if (!match) continue;
        seen.add(valueElement);
        candidates.push({
          strategy: 'proximity',
          valueElement,
          position,
          token,
          n: match.count.value,
          nApproximate: match.count.approximate,
          sampleElement: match.container,
          container: match.container,
          metric,
          confidence: match.confidence,
          lang,
        });
      }
    }
    return candidates;
  }

  /**
   * Walks up from the value to the smallest block that names it a win rate and
   * holds its game count.
   * @param {Element} element  Where the percentage was found.
   * @param {TextPosition} position
   * @param {number} length  Characters in the value.
   * @param {string} lang
   * @returns {{ container: Element, count: NumberToken, confidence: number } | null}
   */
  function pairInContainer(element, position, length, lang) {
    const { text, noise, parse } = MarginOverlay;
    let container = /** @type {Element | null} */ (element);
    for (let level = 0; container && level <= MAX_LEVELS; level++, container = container.parentElement) {
      if (container === container.ownerDocument.body) break;
      const containerText = text.textOf(container);
      if (containerText.length >= MAX_CONTAINER_TEXT) break;

      // Where is our value inside this block?
      const range = container.ownerDocument.createRange();
      range.setStart(container, 0);
      range.setEnd(position.startNode, position.startOffset);
      const start = range.toString().length;
      const end = start + length;

      const percents = parse.findNumbers(containerText, { lang }).filter((t) => t.kind === 'percent' || t.kind === 'delta');
      if (percents.length > MAX_PERCENTS_IN_CONTAINER) return null;

      const label = nearestLabel(findLabels(containerText), start, Math.max(end, start + 1));
      if (!label) continue;
      if (label.kind === 'excluded') return null;
      if (noise.mentionsNoise(containerText)) return null;

      // Another percentage between the label and ours belongs to that label.
      const between = percents.some((t) => {
        const tokenStart = t.start;
        return tokenStart !== start && ((label.end <= tokenStart && tokenStart < start) || (end <= tokenStart && tokenStart < label.start));
      });
      if (between) return null;

      const count = findSampleCount(containerText, lang) ?? findSampleCount(attributeText(container), lang);
      if (!count) continue;
      const confidence = label.strength >= 1 ? STRONG_CONFIDENCE : WEAK_CONFIDENCE;
      return { container, count, confidence };
    }
    return null;
  }

  const api = { findCandidates, findSampleCount };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.proximity = api;
  }
})(globalThis);
