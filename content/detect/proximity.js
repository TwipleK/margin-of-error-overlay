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
 *
 * A win–loss record that gives exactly the shown percentage ("229W 141L 61.9%")
 * needs no label: the numbers prove what it is.
 */
(function (root) {
  'use strict';

  const MAX_LEVELS = 5;
  const MAX_CONTAINER_TEXT = 300;
  /** A label further away than this from the percentage doesn't describe it. */
  const MAX_LABEL_DISTANCE = 60;
  /** How far a count may sit from its sample word ("1,234 games", "Games: 1,234"). */
  const COUNT_GAP = 4;
  /** Several percentages in a block make pairing guesswork, unless the value has a label of its own. */
  const MAX_PERCENTS_IN_CONTAINER = 4;
  const STRONG_CONFIDENCE = 0.85;
  const WEAK_CONFIDENCE = 0.75;
  /** Proximity doesn't look inside tables: the table strategy reads those with their headers. */
  const TABLE_SELECTOR = 'table, [role="table"], [role="grid"], [role="treegrid"], [role="row"]';
  /** Sample words that are safe without a table header; "n", "#" and "count" are too short and common. */
  const SAMPLE_WORDS = ['games', 'matches', 'spiele', 'partien', 'picks', 'played', 'sample size', 'sample'];
  /** "≥ 100 picks", "min. 50 games", "last 20 games", "best of 3 matches": a filter or a part, not the sample behind the value. */
  const NOT_THE_TOTAL_BEFORE = /(?:[≥≤<>+]|(?<!\p{L})(?:last|past|recent|next|first|best of|top|letzten?|letzter|nächsten?|ersten?|min|max|minimum|maximum|at least|over|under|mindestens|über|ab|unter))[.:]?\s*$/iu;
  /** "20 games lost", "3 matches ago", "12 games per day": not how many were played in all. */
  const NOT_THE_TOTAL_AFTER = /^\s*(?:won|lost|behind|left|remaining|ago|today|per|in a row|streak|gewonnen|verloren|übrig|heute|pro|am stück)(?!\p{L})/iu;
  /** "Lost games: 20" */
  const PART_BEFORE = /(?<!\p{L})(?:won|lost|last|gewonnene|verlorene|zuletzt|letzte)\s*$/iu;
  /** "Average win rate", "Avg WR", "Average Emerald+ win rate": a benchmark, not this value's own games. */
  const AVERAGE_BEFORE = /(?<!\p{L})(?:avg|average|mean|durchschnittliche|durchschnitts|ø)\.?[\s-]*(?:[^\s\d]+\s+)?$/iu;

  // ---------------------------------------------------------------- labels

  /**
   * @typedef {object} LabelHit
   * @property {number} start
   * @property {number} end
   * @property {'winRate' | 'change' | 'excluded'} kind
   * @property {number} strength
   */

  /**
   * @param {string} lower  Lower-cased text.
   * @param {{ start: number, end: number }} hit
   * @param {string} word
   * @returns {boolean}  True if the word stands right before or after the label.
   */
  function isBeside(lower, hit, word) {
    const after = lower.slice(hit.end, hit.end + word.length + 3).replace(/^[^\p{L}\p{N}%]{1,2}/u, '');
    if (after.startsWith(word) && !/\p{L}/u.test(after[word.length] ?? ' ')) return true;
    const before = lower.slice(Math.max(0, hit.start - word.length - 3), hit.start).replace(/[^\p{L}\p{N}%]{1,2}$/u, '');
    return before.endsWith(word) && !/\p{L}/u.test(before[before.length - word.length - 1] ?? ' ');
  }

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
    for (const word of [...keywords.EXCLUDE_WORDS, ...keywords.MODEL_STAT_WORDS]) collect(word, 'excluded', 1);
    for (const hit of hits) {
      // "Win rate added", "Expected win rate"
      const isModelStat = [...keywords.EFFECT_WORDS, ...keywords.FORECAST_WORDS].some((word) => isBeside(lower, hit, word));
      if (hit.kind === 'winRate' && isModelStat) hit.kind = 'excluded';
    }
    /** @type {LabelHit[]} */
    const changes = [];
    for (const word of keywords.CHANGE_WORDS) {
      for (const hit of hits) {
        // "WR Delta", "Δ Win Rate", "win rate change"
        if (hit.kind === 'winRate' && isBeside(lower, hit, word)) changes.push(hit);
      }
    }
    for (const hit of changes) hit.kind = 'change';
    for (const hit of hits) {
      if (hit.kind === 'winRate' && AVERAGE_BEFORE.test(lower.slice(Math.max(0, hit.start - 40), hit.start))) hit.kind = 'excluded';
    }
    // "win probability" also contains "win": the longer, excluded label wins.
    return hits.filter((hit) => hit.kind === 'excluded' || !hits.some((other) => other.kind === 'excluded' && other !== hit && other.start <= hit.start && other.end >= hit.end));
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
   * The count written right before the sample word at `at`: "1,234 games", "(1.5K picks)".
   * @param {string} text
   * @param {number} at
   * @param {string} lang
   * @returns {{ count: NumberToken, start: number } | null}
   */
  function countBefore(text, at, lang) {
    const { parse } = MarginOverlay;
    const from = Math.max(0, at - 24);
    const before = text.slice(from, at);
    // The last number, because the ones before it belong to something else: "Rank 3 1.2K games".
    const token = parse.findNumbers(before, { lang }).at(-1);
    const count = token && parse.parseCount(token.raw, { lang });
    if (!token || !count || token.signed || count.value < 1 || !/^[\s\u00A0]*$/.test(before.slice(token.end)) || before.length - token.end > COUNT_GAP) return null;
    // "18 320 games" is either 18,320 games or "Level 18" and 320 games.
    if (count.raw.length === 3 && /(?<![\d.,])\d{1,3} $/.test(before.slice(0, token.start))) return null;
    if (NOT_THE_TOTAL_BEFORE.test(text.slice(0, from + token.start))) return null;
    return { count, start: from + token.start };
  }

  /**
   * The count written right after the sample word that ends at `end`: "Games: 1,234", "Games 1.2K".
   * @param {string} text
   * @param {number} end
   * @param {string} lang
   * @returns {{ count: NumberToken, end: number, separated: boolean } | null}
   */
  function countAfter(text, end, lang) {
    const { parse } = MarginOverlay;
    const after = text.slice(end, end + 24);
    const lead = after.match(/^[\s:=\u00A0]*/)?.[0] ?? '';
    if (lead.length > COUNT_GAP) return null;
    const rest = after.slice(lead.length);
    const count = parse.parseCount(rest, { lang });
    if (!count || count.start !== 0 || count.value < 1 || rest[count.end] === '+' || parse.countsTime(rest, count)) return null;
    return { count, end: end + lead.length + count.end, separated: /[:=]/.test(lead) };
  }

  /**
   * Every game count written next to a sample word in the text.
   * @param {string} text
   * @param {string} lang
   * @returns {Generator<NumberToken, void>}
   */
  function* sampleCounts(text, lang) {
    const { parse } = MarginOverlay;
    const lower = text.toLowerCase();

    for (const word of SAMPLE_WORDS) {
      for (let at = lower.indexOf(word); at !== -1; at = lower.indexOf(word, at + 1)) {
        const end = at + word.length;
        if (/[\p{L}]/u.test(lower[at - 1] ?? ' ') || /[\p{L}]/u.test(lower[end] ?? ' ')) continue;
        if (NOT_THE_TOTAL_AFTER.test(text.slice(end)) || PART_BEFORE.test(text.slice(0, at))) continue;

        const before = countBefore(text, at, lang);
        const after = countAfter(text, end, lang);
        const only = after?.separated ? after : before && after ? null : before ?? after;
        if (only) yield only.count;
        if (only || !before || !after) continue;
        // "52.1% 320 games 14 kills" or "Rank 4 Games 320": the number that stands
        // free on its other side belongs to the word. If neither tells, the word's
        // capital does: a label is written "Games", a unit "games".
        const beforeIsFree = !/\p{L}\s*$/u.test(text.slice(0, before.start));
        const afterIsFree = !/^\s*\p{L}/u.test(text.slice(after.end));
        if (beforeIsFree !== afterIsFree) yield beforeIsFree ? before.count : after.count;
        else if (text[at] === lower[at]) yield before.count;
        // Two readings that are equally good: better none than a wrong one.
      }
    }

    // "n = 1,234"
    const nEquals = text.match(/(?:^|[^\p{L}])n\s*=\s*([\d][\d.,'’\s ]*[kKmM]?)/u);
    if (nEquals) {
      const count = parse.parseCount(nEquals[1].trim(), { lang });
      if (count && count.value >= 1) yield count;
    }
  }

  /**
   * The first game count in the text.
   * @param {string} text
   * @param {string} lang
   * @returns {NumberToken | null}
   */
  function findSampleCount(text, lang) {
    return sampleCounts(text, lang).next().value ?? null;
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
   * What a block of the page says. Read once per scan: neighbouring values share their blocks.
   * @typedef {object} BlockFacts
   * @property {string} text
   * @property {boolean} noise
   * @property {import('../parse.js').GameRecord | null} record
   * @property {NumberToken[]} percents
   * @property {LabelHit[]} labels
   * @property {NumberToken | null} count
   */

  /**
   * @param {Element} container
   * @param {string} lang
   * @param {Map<Element, BlockFacts | null>} blocks  Facts of the blocks read so far.
   * @returns {BlockFacts | null}  null for a block too long to be a card.
   */
  function blockFacts(container, lang, blocks) {
    const known = blocks.get(container);
    if (known !== undefined) return known;
    const { text, noise, parse } = MarginOverlay;
    const content = text.textOf(container);
    /** @type {BlockFacts | null} */
    const facts =
      content.length >= MAX_CONTAINER_TEXT
        ? null
        : {
            text: content,
            noise: noise.mentionsNoise(content),
            record: parse.parseRecord(content, { lang }),
            percents: parse.findNumbers(content, { lang }).filter((t) => t.kind === 'percent' || t.kind === 'delta'),
            labels: findLabels(content),
            count: findSampleCount(content, lang) ?? findSampleCount(attributeText(container), lang),
          };
    blocks.set(container, facts);
    return facts;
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
    /** @type {Map<Element, BlockFacts | null>} */
    const blocks = new Map();

    for (const element of elementsWithPercent(scope)) {
      if (element.closest(TABLE_SELECTOR) || noise.isExcludedElement(element)) continue;
      const elementText = text.textOf(element);
      // A long block isn't a card; pairInContainer would reject it anyway, and
      // mapping every number in it back to the page costs time per number.
      if (elementText.length >= MAX_CONTAINER_TEXT) continue;
      const lang = text.langOf(element);

      for (const token of parse.findNumbers(elementText, { lang })) {
        if (token.kind !== 'percent' && token.kind !== 'delta') continue;
        const position = text.positionOf(element, token.start, token.end);
        const valueElement = position && text.containingElement(position);
        if (!position || !valueElement || seen.has(valueElement)) continue;

        const match = pairInContainer(element, position, token, lang, blocks);
        const metric = match && tables.metricForToken(token, options.settings, { meaning: match.meaning });
        if (!match || !metric) continue;
        seen.add(valueElement);
        candidates.push({
          strategy: 'proximity',
          valueElement,
          position,
          token,
          n: match.n,
          nApproximate: match.approximate,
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
   * Whether the game count in this block can belong to the value. A count with
   * a percentage of its own ("223,892 games · 43.8% of games") is part of
   * another statement, unless that percentage is a known share of the same
   * games ("Pick rate 66.6% · 2,038 games").
   * @param {Element} container
   * @param {Text} valueNode
   * @param {BlockFacts} facts  The container's.
   * @param {string} lang
   * @returns {boolean}
   */
  function isCountOfValue(container, valueNode, facts, lang) {
    const { text } = MarginOverlay;
    let tile = container;
    for (;;) {
      const smaller = [...tile.children].find((child) => findSampleCount(text.textOf(child), lang));
      if (!smaller) break;
      tile = smaller;
    }
    if (tile === container || tile.contains(valueNode)) return true;
    const walker = container.ownerDocument.createTreeWalker(tile, NodeFilter.SHOW_TEXT);
    const first = /** @type {Text | null} */ (walker.nextNode());
    const from = first ? text.indexIn(container, first, 0) : -1;
    const to = from + text.textOf(tile).length;
    return facts.percents.every((p) => p.start < from || p.end > to || nearestLabel(facts.labels, p.start, p.end)?.kind === 'excluded');
  }

  /**
   * @typedef {object} CardPair
   * @property {Element} container
   * @property {number} n
   * @property {boolean} approximate
   * @property {'winRate' | 'change'} meaning
   * @property {number} confidence
   */

  /**
   * Walks up from the value to the smallest block that names it a win rate and
   * holds its game count.
   * @param {Element} element  Where the percentage was found.
   * @param {TextPosition} position
   * @param {NumberToken} token
   * @param {string} lang
   * @param {Map<Element, BlockFacts | null>} blocks
   * @returns {CardPair | null}
   */
  function pairInContainer(element, position, token, lang, blocks) {
    const { text } = MarginOverlay;
    /** The label found in a block without any other percentage: "52.98% / Win Rate" as one tile. @type {LabelHit | null} */
    let ownLabel = null;
    let container = /** @type {Element | null} */ (element);
    for (let level = 0; container && level <= MAX_LEVELS; level++, container = container.parentElement) {
      if (container === container.ownerDocument.body) break;
      const facts = blockFacts(container, lang, blocks);
      if (!facts) break;
      const { record, percents, count } = facts;

      // Where is our value inside this block?
      const start = text.indexIn(container, position.startNode, position.startOffset);
      const end = start + token.raw.length;

      if (record && !token.signed && !facts.noise) {
        const n = MarginOverlay.tables.gamesConfirmedBy(record, token);
        if (n !== null) {
          return { container, n, approximate: false, meaning: 'winRate', confidence: STRONG_CONFIDENCE };
        }
      }

      if (percents.length > MAX_PERCENTS_IN_CONTAINER && !ownLabel) return null;

      /** @type {LabelHit | null} */
      const label = ownLabel ?? nearestLabel(facts.labels, start, Math.max(end, start + 1));
      if (!label) continue;
      if (label.kind === 'excluded') return null;
      if (facts.noise) return null;
      if (percents.length === 1) ownLabel = label;

      // Another percentage between the label and ours belongs to that label.
      const between = percents.some((t) => {
        const tokenStart = t.start;
        return tokenStart !== start && ((label.end <= tokenStart && tokenStart < start) || (end <= tokenStart && tokenStart < label.start));
      });
      if (!ownLabel && between) return null;

      if (!count) continue;
      // Two win rates and two different counts: nothing says which belong together.
      const winRates = percents.filter((p) => nearestLabel(facts.labels, p.start, p.end)?.kind === 'winRate');
      if (winRates.length > 1 && new Set([...sampleCounts(facts.text, lang)].map((c) => c.value)).size > 1) return null;
      if (!isCountOfValue(container, position.startNode, facts, lang)) return null;
      return {
        container,
        n: count.value,
        approximate: count.approximate,
        meaning: label.kind === 'change' ? 'change' : 'winRate',
        confidence: label.strength >= 1 ? STRONG_CONFIDENCE : WEAK_CONFIDENCE,
      };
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
