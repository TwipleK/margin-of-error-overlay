// @ts-check
/**
 * Keyword dictionaries for recognising columns and labels, plus the rule for
 * spotting generated ("hashed") class names that must never end up in a selector.
 *
 * Pure functions with no DOM access, so the Node unit tests can require() them.
 */

/**
 * A keyword and how sure a match makes us. Weak keywords ("win", "#", "n") also
 * show up in headers that mean something else, so they score lower.
 * @typedef {{ word: string, strength: number }} Keyword
 */

/**
 * @typedef {object} LabelClass
 * @property {number} winRate  0 if the label doesn't name a win rate, else the keyword strength.
 * @property {number} sample  Same for sample sizes.
 * @property {boolean} excluded  Names a pick rate, ban rate, KDA, … (matters only for percentage columns).
 * @property {boolean} change  Names a change of a win rate ("WR Delta", "Δ Win Rate"), not the win rate itself.
 * @property {boolean} wins  Names a column of won games ("W", "Wins").
 * @property {boolean} losses  Names a column of lost games ("L", "Losses").
 * @property {boolean} noise  Names a discount, battery, progress, …
 */

(function (root) {
  'use strict';

  /** @type {Keyword[]} */
  const WIN_RATE_KEYWORDS = [
    ...[
      'win rate', 'winrate', 'win%', 'win %', 'win pct', 'win percentage', 'winning percentage', 'victory rate',
      'siegrate', 'siegesrate', 'siegquote', 'siegesquote', 'gewinnrate', 'gewinnquote',
    ].map((word) => ({ word, strength: 1 })),
    { word: 'wr', strength: 0.95 },
    { word: 'win', strength: 0.85 },
  ];

  /** @type {Keyword[]} */
  const SAMPLE_KEYWORDS = [
    ...['games', 'matches', 'spiele', 'partien', 'picks', 'sample size', 'sample', 'played', 'gespielt'].map((word) => ({ word, strength: 1 })),
    ...['n', '#', 'gp', 'count', 'anzahl'].map((word) => ({ word, strength: 0.75 })),
  ];

  /** Percentage columns with these words are never win rates. A bare "picks" column of counts is a sample size, so it's not here. */
  const EXCLUDE_WORDS = [
    'pick rate', 'pickrate', 'pick %', 'pick%', 'ban', 'ban rate', 'banrate', 'play rate', 'popularity', 'presence',
    'kda', 'cs', 'gold', 'dmg', 'tier', 'rank', 'rang',
    // Estimates of a model, not "won x out of n games". They must never be compared with 50%.
    'wpa', 'win probability', 'win prob', 'win chance', 'win shares', 'probability added', 'gewinnwahrscheinlichkeit', 'siegwahrscheinlichkeit',
  ];

  /** Next to a win-rate word, these make it a change of the win rate. "δ" is a lower-cased "Δ". */
  const CHANGE_WORDS = ['delta', 'δ', 'change', 'diff', 'difference', 'trend', 'veränderung', 'änderung', 'differenz'];

  const WIN_COUNT_WORDS = ['w', 'wins', 'won', 'games won', 'siege', 'gewonnen'];
  const LOSS_COUNT_WORDS = ['l', 'losses', 'lost', 'games lost', 'niederlagen', 'verloren'];
  /** "Games won" and "Games behind" name games, but not how many were played. */
  const NOT_ALL_GAMES_WORDS = ['won', 'lost', 'behind', 'gewonnen', 'gewonnene', 'verloren', 'verlorene'];

  /** Percentages near these words are discounts, hardware or weather, never stats. */
  const NOISE_WORDS = [
    'off', 'sale', 'discount', 'rabatt', 'battery', 'akku', 'progress', 'loaded', 'cpu', 'ram', 'humidity', 'chance of rain',
  ];

  /**
   * Lower-cases a header or label and strips sort arrows and other decoration,
   * keeping letters, digits, "%" and "#".
   * @param {string} text
   * @returns {string}
   */
  function normalizeLabel(text) {
    return text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}%#]+/gu, ' ')
      .trim();
  }

  /** @type {Map<string, RegExp>} */
  const wordPatternCache = new Map();

  /**
   * Whether the label contains the keyword as a whole word ("Win Rate (%)" contains
   * "win rate"; "Wins" does not contain "win").
   * @param {string} normalizedLabel  From normalizeLabel.
   * @param {string} word
   * @returns {boolean}
   */
  function containsWord(normalizedLabel, word) {
    let pattern = wordPatternCache.get(word);
    if (!pattern) {
      const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u');
      wordPatternCache.set(word, pattern);
    }
    return pattern.test(normalizedLabel);
  }

  /**
   * @param {string} normalizedLabel
   * @param {Keyword[]} keywords
   * @returns {number}  Strength of the best matching keyword, or 0.
   */
  function bestStrength(normalizedLabel, keywords) {
    let best = 0;
    for (const { word, strength } of keywords) {
      if (strength > best && containsWord(normalizedLabel, word)) best = strength;
    }
    return best;
  }

  /**
   * What a column header or label says the values next to it are.
   * @param {string} text  Raw header text, title or aria-label.
   * @returns {LabelClass}
   */
  function classifyLabel(text) {
    const label = normalizeLabel(text);
    return {
      winRate: bestStrength(label, WIN_RATE_KEYWORDS),
      sample: NOT_ALL_GAMES_WORDS.some((word) => containsWord(label, word)) ? 0 : bestStrength(label, SAMPLE_KEYWORDS),
      excluded: EXCLUDE_WORDS.some((word) => containsWord(label, word)),
      change: CHANGE_WORDS.some((word) => containsWord(label, word)),
      wins: WIN_COUNT_WORDS.includes(label),
      losses: LOSS_COUNT_WORDS.includes(label),
      noise: containsNoise(label),
    };
  }

  /**
   * What a header cell says, from its text and, if that says nothing we know,
   * from its title / aria-label. A "#" whose aria-label is "Rank" is a rank.
   * @param {string} text
   * @param {string} hint
   * @returns {LabelClass}
   */
  function classifyHeader(text, hint) {
    const own = classifyLabel(text);
    if (!hint || own.winRate > 0 || own.excluded || own.wins || own.losses || own.sample === 1) return own;
    const hinted = classifyLabel(hint);
    return own.sample > 0 && !hinted.excluded ? own : hinted;
  }

  /**
   * @param {string} text  Any text; it is normalised here.
   * @returns {boolean}
   */
  function containsNoise(text) {
    const label = normalizeLabel(text);
    return NOISE_WORDS.some((word) => containsWord(label, word));
  }

  /**
   * @param {string} text
   * @returns {boolean}  True if the text names a win rate (for teach mode's "compare against 50%" default).
   */
  function looksLikeWinRate(text) {
    const { winRate, excluded, change } = classifyLabel(text);
    return winRate > 0 && !excluded && !change;
  }

  /**
   * @param {string} text
   * @returns {boolean}  True if the text names a change around 0, such as "WPA" or "WR Delta" (for teach mode's default type).
   */
  function looksLikeChange(text) {
    const label = normalizeLabel(text);
    return [...CHANGE_WORDS, 'wpa', 'probability added'].some((word) => containsWord(label, word));
  }

  const HASHED_CLASS_PATTERNS = [
    /^css-[a-z0-9]+$/i, // emotion
    /^sc-[a-z]+$/i, // styled-components component id
    /^_[a-z0-9]{5,}$/i, // CSS modules, minified
    /^jsx-\d+$/, // styled-jsx
    /__[a-z0-9]{5}$/i, // CSS modules: "Table_row__3xYz9"
  ];

  /**
   * Whether a class name was generated by a CSS-in-JS tool or bundler. Such names
   * change with every site deploy, so selectors built from them would break.
   * @param {string} name
   * @returns {boolean}
   */
  function isUnstableClassName(name) {
    if (HASHED_CLASS_PATTERNS.some((pattern) => pattern.test(name))) return true;
    // styled-components' second class: short random letters with inner capitals ("bdVaJa", "kJhGfD").
    if (/^[a-zA-Z]{5,8}$/.test(name) && (name.slice(1).match(/[A-Z]/g) || []).length >= 2) return true;
    // Mostly mixed letters and digits: "a1b2c3", "x9fT3k", "row-3xk92b".
    return name.split(/[-_]/).some((part) => part.length >= 5 && (part.match(/[a-z]\d|\d[a-z]/gi) || []).length >= 2);
  }

  /**
   * @param {Iterable<string>} classNames
   * @returns {string[]}  The stable class names, sorted, so two elements with the same styling compare equal.
   */
  function stableClassNames(classNames) {
    return [...classNames].filter((name) => !isUnstableClassName(name)).sort();
  }

  const api = {
    WIN_RATE_KEYWORDS,
    SAMPLE_KEYWORDS,
    EXCLUDE_WORDS,
    CHANGE_WORDS,
    NOISE_WORDS,
    normalizeLabel,
    classifyLabel,
    classifyHeader,
    containsNoise,
    looksLikeWinRate,
    looksLikeChange,
    isUnstableClassName,
    stableClassNames,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.keywords = api;
  }
})(globalThis);
