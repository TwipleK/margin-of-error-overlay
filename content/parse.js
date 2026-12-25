// @ts-check
/**
 * Number parsing: finds percentages, signed values and game counts in page text.
 *
 * Pure functions with no DOM access. In the browser this file is a classic
 * content script that attaches to `globalThis.MarginOverlay.parse`; in Node the
 * unit tests `require()` it.
 */

/**
 * @typedef {'percent' | 'delta' | 'number' | 'count'} TokenKind
 *   percent: "51.2%". delta: a signed percentage, "+2.1%".
 *   number: a plain decimal or signed value without "%", "1.5", "−0.4".
 *   count: a whole number, "1,234", "12.345", "1.2k".
 */

/**
 * @typedef {object} NumberToken
 * @property {number} value  The number as the page writes it: "51.2%" → 51.2, "−0.4" → -0.4, "1.2k" → 1200.
 * @property {TokenKind} kind
 * @property {string} raw  The exact characters matched, so the caller can build a Range over them.
 * @property {number} start  Index of the first matched character in the input text.
 * @property {number} end  Index just after the last matched character.
 * @property {boolean} signed  The page wrote an explicit "+" or "−".
 * @property {number} decimals  Digits after the decimal separator (0 for whole numbers).
 * @property {boolean} approximate  The site rounded the count ("1.2k", "1,2 Mio."), so it could be off by a few percent.
 */

/**
 * How to read a single "." or "," whose meaning isn't clear from the text alone.
 * - percent: always decimal ("51,234%" is 51.234).
 * - scaled: always decimal ("1,2k" is 1200).
 * - count: decimal unless exactly three digits follow ("1.234" games is 1234).
 * - plain: like count, but the page language can claim the separator as decimal ("1,234" on a German page is 1.234).
 * @typedef {'percent' | 'scaled' | 'count' | 'plain'} ReadContext
 */

/**
 * @typedef {object} RawMatch
 * @property {string} raw
 * @property {number} start
 * @property {string | undefined} sign
 * @property {string} digits
 * @property {boolean} hasPercent
 * @property {string | undefined} scale
 */

/** @typedef {{ wins: number, losses: number, ties: number }} GameRecord */

/** @typedef {{ lang?: string }} ParseOptions  `lang` is the page's `lang` attribute, e.g. "de" or "en-US". */

(function (root) {
  'use strict';

  // Sites put these inside numbers ("1 234") and before "%" ("51,2 %"). A plain
  // space is accepted only before "%": inside a number it could glue two separate numbers together.
  const GROUP_SPACES = '\\u00A0\\u2009\\u202F';
  // Swiss pages write 1'234 or 1’234.
  const GROUP_MARKS = `'\\u2019${GROUP_SPACES}`;
  const SIGNS = '+\\-\\u2212';

  const NUMBER_PATTERN = new RegExp(
    // Not glued to a word, a digit or another sign: skips "v1.2", "10-5", "x2".
    `(?<![\\p{L}\\p{N}.,${SIGNS}])` +
      `(?<sign>[${SIGNS}])?` +
      // Digits in groups of three ("1,234", "12.345.678", "1 234,5"), plain digits ("51,2"),
      // or a rate without its zero, the way US sports tables write it (".583").
      `(?<digits>\\d{1,3}(?:[.,${GROUP_MARKS}]\\d{3})+(?!\\d)(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)?|[.,]\\d{3}(?!\\d))` +
      '(?:' +
      `(?<percent>[ ${GROUP_SPACES}]?%)` +
      `|(?<scale>[ ${GROUP_SPACES}]?(?:Tsd|Mio)\\.?|[kKmM])(?![\\p{L}\\p{N}])` +
      '|(?![\\p{L}\\p{N}%]))',
    'gu'
  );

  /** German pages write S for Siege and N for Niederlagen. */
  const RECORD_PATTERN =
    /(?<![\p{L}\p{N}.,])(\d[\d.,]*)\s?(?:W|wins?|S|Siege)(?!\p{L})[\s·•,/|:-]*(\d[\d.,]*)\s?(?:L|loss(?:es)?|N|Niederlagen?)(?![\p{L}\p{N}])/iu;

  const SCORE_PATTERN = /^(\d[\d.,]*)\s*[-–—:]\s*(\d[\d.,]*)(?:\s*[-–—:]\s*(\d[\d.,]*))?$/;

  /** @type {Record<string, number>} */
  const SCALE_FACTORS = { k: 1e3, tsd: 1e3, m: 1e6, mio: 1e6 };

  /** @type {Map<string, string>} */
  const decimalSeparatorCache = new Map();

  /**
   * The decimal separator the page's language uses, or '' if unknown.
   * @param {string | undefined} lang  A BCP 47 tag such as "de" or "en-US".
   * @returns {'.' | ',' | ''}
   */
  function decimalSeparatorFor(lang) {
    if (!lang) return '';
    let separator = decimalSeparatorCache.get(lang);
    if (separator === undefined) {
      try {
        const parts = new Intl.NumberFormat(lang).formatToParts(1.5);
        separator = parts.find((part) => part.type === 'decimal')?.value ?? '';
      } catch {
        separator = ''; // Invalid lang attributes are common; treat them as unknown.
      }
      decimalSeparatorCache.set(lang, separator);
    }
    return separator === '.' || separator === ',' ? separator : '';
  }

  /**
   * Turns the digits of a match into a number, deciding which separator is the decimal one.
   * @param {string} digits  e.g. "1.234,5", "1 234", "51,2"
   * @param {ReadContext} context
   * @param {string} decimalSeparator  From the page language, or '' if unknown.
   * @returns {{ value: number, decimals: number } | null}  null if the separators make no sense.
   */
  function readDigits(digits, context, decimalSeparator) {
    if (/^[.,]/.test(digits)) return { value: Number(`0.${digits.slice(1)}`), decimals: digits.length - 1 };
    const hasSpaceGroups = /['\u2019\u00A0\u2009\u202F]/.test(digits);
    const compact = digits.replace(/['\u2019\u00A0\u2009\u202F]/g, '');
    const separators = [...compact.matchAll(/[.,]/g)].map((m) => ({ char: m[0], index: m.index ?? 0 }));

    let decimalIndex = -1;
    if (separators.length > 0) {
      const last = separators[separators.length - 1];
      const distinctChars = new Set(separators.map((s) => s.char));
      if (distinctChars.size === 2) {
        // "1,234.5" or "1.234,5": the last separator is the decimal one, and it may appear only once.
        if (separators.slice(0, -1).some((s) => s.char === last.char)) return null;
        decimalIndex = last.index;
      } else if (separators.length === 1) {
        const digitsAfter = compact.length - last.index - 1;
        // "0.015" can't be fifteen with a thousands separator: nobody writes a leading zero group.
        const leadingZero = compact.startsWith('0') && last.index === 1;
        if (hasSpaceGroups || leadingZero || context === 'percent' || context === 'scaled') {
          decimalIndex = last.index;
        } else if (context === 'count') {
          decimalIndex = digitsAfter === 3 ? -1 : last.index;
        } else {
          decimalIndex = digitsAfter === 3 && last.char !== decimalSeparator ? -1 : last.index;
        }
      }
      // Otherwise the same separator repeats ("1.234.567"), so they are all thousands separators.
    }

    const integerPart = (decimalIndex === -1 ? compact : compact.slice(0, decimalIndex)).replace(/[.,]/g, '');
    const fractionPart = decimalIndex === -1 ? '' : compact.slice(decimalIndex + 1);
    const value = Number(fractionPart ? `${integerPart}.${fractionPart}` : integerPart);
    return Number.isFinite(value) ? { value, decimals: fractionPart.length } : null;
  }

  /**
   * All number-shaped spans in the text, before deciding what they mean.
   * @param {string} text
   * @returns {RawMatch[]}
   */
  function scanRawMatches(text) {
    /** @type {RawMatch[]} */
    const matches = [];
    for (const m of text.matchAll(NUMBER_PATTERN)) {
      const groups = m.groups ?? {};
      matches.push({
        raw: m[0],
        start: m.index ?? 0,
        sign: groups.sign,
        digits: groups.digits,
        hasPercent: groups.percent !== undefined,
        scale: groups.scale,
      });
    }
    return matches;
  }

  /**
   * @param {string | undefined} sign
   * @returns {number}
   */
  function signFactor(sign) {
    return sign === '-' || sign === '\u2212' ? -1 : 1;
  }

  /**
   * @param {RawMatch} match
   * @param {ReadContext} plainContext  How to read a match that has neither "%" nor a k/M suffix.
   * @param {string} decimalSeparator
   * @returns {NumberToken | null}
   */
  function interpret(match, plainContext, decimalSeparator) {
    const base = {
      raw: match.raw,
      start: match.start,
      end: match.start + match.raw.length,
      signed: match.sign !== undefined,
    };

    if (match.hasPercent) {
      const read = readDigits(match.digits, 'percent', decimalSeparator);
      if (!read) return null;
      return {
        ...base,
        value: signFactor(match.sign) * read.value,
        kind: match.sign ? 'delta' : 'percent',
        decimals: read.decimals,
        approximate: false,
      };
    }

    if (match.scale !== undefined) {
      if (match.sign) return null; // A signed "+1.2k" isn't a game count.
      const read = readDigits(match.digits, 'scaled', decimalSeparator);
      const factor = SCALE_FACTORS[match.scale.trim().replace('.', '').toLowerCase()];
      if (!read || !factor) return null;
      return { ...base, value: Math.round(read.value * factor), kind: 'count', decimals: 0, approximate: true };
    }

    const read = readDigits(match.digits, plainContext, decimalSeparator);
    if (!read) return null;
    const isWhole = read.decimals === 0 && !match.sign;
    return {
      ...base,
      value: signFactor(match.sign) * read.value,
      kind: isWhole ? 'count' : 'number',
      decimals: read.decimals,
      approximate: false,
    };
  }

  /**
   * Finds every number in a piece of text and guesses what kind it is.
   * @param {string} text
   * @param {ParseOptions} [options]
   * @returns {NumberToken[]}  In the order they appear in the text.
   */
  function findNumbers(text, options = {}) {
    const decimalSeparator = decimalSeparatorFor(options.lang);
    /** @type {NumberToken[]} */
    const tokens = [];
    for (const match of scanRawMatches(text)) {
      const token = interpret(match, 'plain', decimalSeparator);
      if (token) tokens.push(token);
    }
    return tokens;
  }

  /**
   * The first percentage ("51.2%") or signed percentage ("+2.1%") in the text.
   * @param {string} text
   * @returns {NumberToken | null}
   */
  function parsePercent(text) {
    for (const match of scanRawMatches(text)) {
      if (!match.hasPercent) continue;
      const token = interpret(match, 'percent', '');
      if (token) return token;
    }
    return null;
  }

  /**
   * The first game count in the text. Unlike findNumbers, a single separator
   * followed by exactly three digits always means thousands here ("1.234" → 1234),
   * because the caller already knows it is looking at a count.
   * @param {string} text
   * @param {ParseOptions} [options]
   * @returns {NumberToken | null}
   */
  function parseCount(text, options = {}) {
    const decimalSeparator = decimalSeparatorFor(options.lang);
    for (const match of scanRawMatches(text)) {
      if (match.hasPercent || match.sign) continue;
      const token = interpret(match, 'count', decimalSeparator);
      if (token && token.kind === 'count') return token;
    }
    return null;
  }

  /** "3 days ago" or "14 h" counts time, not games. */
  const TIME_AFTER = /^\s*(?:ago|years?|months?|weeks?|days?|hours?|hrs?|h|minutes?|mins?|seconds?|secs?|jahren?|monaten?|wochen?|tagen?|stunden?|std|minuten?|sekunden?)(?!\p{L})/iu;

  /**
   * @param {string} text
   * @param {NumberToken} token
   * @returns {boolean}  True if a unit of time follows the number.
   */
  function countsTime(text, token) {
    return TIME_AFTER.test(text.slice(token.end));
  }

  /**
   * The count in a text that holds one number and nothing else that could be
   * meant: "1,234" or "1,234 games". "7-3", "1 234", "12 / 40" and "3 days ago"
   * give null, because guessing which number is the count would be worse than none.
   * @param {string} text
   * @param {ParseOptions} [options]
   * @returns {NumberToken | null}
   */
  function parseOnlyCount(text, options = {}) {
    const count = parseCount(text, options);
    if (!count || countsTime(text, count)) return null;
    return /\d/.test(text.slice(0, count.start) + text.slice(count.end)) ? null : count;
  }

  /**
   * The first value a taught rule can use: a percentage, a signed value or a
   * plain number. Only taught rules call this, because the user has told us what
   * the number means; automatic detection ignores plain decimals.
   * @param {string} text
   * @param {ParseOptions} [options]
   * @returns {NumberToken | null}
   */
  function parseMetricValue(text, options = {}) {
    const token = findNumbers(text, options).find((t) => !t.approximate);
    return token ?? null;
  }

  /**
   * The first number in the text, if it could be a rate or a change written
   * without "%" ("52.70", ".583", "−1.4"). Only for columns whose header names
   * a win rate, because a plain number says nothing about itself.
   * @param {string} text
   * @param {ParseOptions} [options]
   * @returns {NumberToken | null}
   */
  function parsePlainRate(text, options = {}) {
    const [token] = findNumbers(text, options);
    return token && token.kind === 'number' ? token : null;
  }

  /**
   * A win–loss record such as "229W · 141L" or "12 wins, 8 losses".
   * @param {string} text
   * @param {ParseOptions} [options]
   * @returns {GameRecord | null}
   */
  function parseRecord(text, options = {}) {
    return readRecord(text.match(RECORD_PATTERN), options);
  }

  /**
   * A text that is nothing but wins, losses and maybe ties: "6890 - 5977 - 309".
   * It could as well be a date, so callers must check it against a percentage.
   * @param {string} text
   * @param {ParseOptions} [options]
   * @returns {GameRecord | null}
   */
  function parseScore(text, options = {}) {
    return readRecord(text.trim().match(SCORE_PATTERN), options);
  }

  /**
   * @param {RegExpMatchArray | null} match  Wins, losses and perhaps ties in its groups.
   * @param {ParseOptions} options
   * @returns {GameRecord | null}
   */
  function readRecord(match, options) {
    if (!match) return null;
    const [wins, losses, ties] = [match[1], match[2], match[3] ?? '0'].map((part) => parseCount(part, options)?.value ?? null);
    return wins !== null && losses !== null && ties !== null ? { wins, losses, ties } : null;
  }

  const api = { findNumbers, parsePercent, parsePlainRate, parseRecord, parseScore, parseCount, parseOnlyCount, countsTime, parseMetricValue, decimalSeparatorFor };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.parse = api;
  }
})(globalThis);
