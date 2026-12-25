// @ts-check
/**
 * Taught rules: what they look like, which pages they apply to, and storage.
 *
 * A rule says "on this site, rows matching rowSelector hold a value at
 * valuePath and its game count at nPath, and the value is this metric".
 * Rules live in chrome.storage.local (they can outgrow sync's quota).
 * Everything except the storage functions is pure, for the Node tests.
 */

/**
 * @typedef {object} Rule
 * @property {string} id
 * @property {string} hostname  e.g. "coachless.gg"
 * @property {string} pathPattern  "*" for the whole site, else a path where "*" stands for one segment ("/champions/*\/runes").
 * @property {string} rowSelector  CSS selector matching every row (or card) that holds a pair.
 * @property {string} valuePath  Selector from a row to its value, starting with ":scope".
 * @property {string} nPath  Selector from a row to its game count, starting with ":scope".
 * @property {Metric} metric
 * @property {number} createdAt  Milliseconds since 1970.
 * @property {number} version  Rule format version.
 */

(function (root) {
  'use strict';

  const { t } = typeof module !== 'undefined' && module.exports ? require('./i18n.js') : /** @type {any} */ (root).MarginOverlay.i18n;

  const STORAGE_KEY = 'rules';
  const SCHEMA_VERSION = 1;
  const RULE_VERSION = 1;
  const WHOLE_SITE = '*';
  const EXPORT_FORMAT = 'margin-of-error-overlay/rules';

  // ---------------------------------------------------------------- paths

  /**
   * True for path segments that name one item (an id, a number, a hash) and
   * vary between otherwise identical pages.
   * @param {string} segment
   * @returns {boolean}
   */
  function isIdLikeSegment(segment) {
    if (/^\d+$/.test(segment)) return true;
    if (/^[0-9a-f]{8,}$/i.test(segment) && /\d/.test(segment)) return true; // hashes, uuids without dashes
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(segment)) return true; // uuids
    const digits = (segment.match(/\d/g) ?? []).length;
    return segment.length >= 6 && digits >= 3 && digits / segment.length >= 0.3;
  }

  /**
   * The default path pattern for a page: its path with id-like segments as "*".
   * @param {string} pathname  e.g. "/match/12345/overview"
   * @returns {string}  e.g. "/match/*\/overview"
   */
  function pathPatternFor(pathname) {
    const segments = pathname.split('/').map((segment) => (segment && isIdLikeSegment(segment) ? '*' : segment));
    return segments.join('/') || '/';
  }

  /**
   * @param {string} pattern
   * @param {string} pathname
   * @returns {boolean}
   */
  function pathMatches(pattern, pathname) {
    if (pattern === WHOLE_SITE) return true;
    const strip = (/** @type {string} */ path) => (path.length > 1 ? path.replace(/\/+$/, '') : path);
    const regex = new RegExp(
      '^' +
        strip(pattern)
          .split('*')
          .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
          .join('[^/]+') +
        '$'
    );
    return regex.test(strip(pathname));
  }

  /**
   * @param {Rule[]} rules
   * @param {{ hostname: string, pathname: string }} location
   * @returns {Rule[]}  The rules that apply to the page.
   */
  function rulesForLocation(rules, location) {
    return rules.filter((rule) => rule.hostname === location.hostname && pathMatches(rule.pathPattern, location.pathname));
  }

  // ---------------------------------------------------------------- validation

  /**
   * @param {unknown} value
   * @returns {Metric | null}
   */
  function validMetric(value) {
    const m = /** @type {any} */ (value);
    if (!m || typeof m !== 'object') return null;
    if (typeof m.name !== 'string' || !m.name.trim() || m.name.length > 60) return null;
    if (m.valueType !== 'rate' && m.valueType !== 'change') return null;
    if (m.scale !== 'percent' && m.scale !== 'fraction') return null;
    if (m.reference !== null && !(typeof m.reference === 'number' && Number.isFinite(m.reference))) return null;
    if (m.valueType === 'rate' && m.reference !== null && (m.reference <= 0 || m.reference >= 1)) return null;
    return { name: m.name.trim(), valueType: m.valueType, reference: m.reference, scale: m.scale };
  }

  /**
   * A rule as stored, or null if anything about it is unusable.
   * @param {unknown} value
   * @returns {Rule | null}
   */
  function validRule(value) {
    const r = /** @type {any} */ (value);
    if (!r || typeof r !== 'object') return null;
    const strings = ['id', 'hostname', 'pathPattern', 'rowSelector', 'valuePath', 'nPath'];
    if (!strings.every((key) => typeof r[key] === 'string' && r[key].length > 0 && r[key].length < 2000)) return null;
    if (!r.valuePath.startsWith(':scope') || !r.nPath.startsWith(':scope')) return null;
    const metric = validMetric(r.metric);
    if (!metric) return null;
    return {
      id: r.id,
      hostname: r.hostname.toLowerCase(),
      pathPattern: r.pathPattern,
      rowSelector: r.rowSelector,
      valuePath: r.valuePath,
      nPath: r.nPath,
      metric,
      createdAt: typeof r.createdAt === 'number' ? r.createdAt : 0,
      version: RULE_VERSION,
    };
  }

  /**
   * Whatever is in storage, as a list of valid rules.
   * @param {unknown} stored
   * @returns {Rule[]}
   */
  function migrateRules(stored) {
    const list = Array.isArray(stored) ? stored : Array.isArray(/** @type {any} */ (stored)?.rules) ? /** @type {any} */ (stored).rules : [];
    return list.map(validRule).filter(/** @returns {rule is Rule} */ (/** @type {Rule | null} */ rule) => rule !== null);
  }

  /**
   * @returns {string}
   */
  function newRuleId() {
    return `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  // ---------------------------------------------------------------- describing

  /**
   * What a rule compares its values with, for lists: "50%", "0", "Nothing".
   * @param {Metric} metric
   * @returns {string}
   */
  function describeReference(metric) {
    if (metric.reference === null) return t('nothing');
    const value = metric.scale === 'percent' ? metric.reference * 100 : metric.reference;
    const rounded = Math.round(value * 1000) / 1000;
    const unit = metric.scale === 'percent' && metric.valueType === 'rate' ? '%' : '';
    return `${rounded}${unit}`;
  }

  /**
   * @param {Rule} rule
   * @returns {string}  "Whole site" (translated) or the path pattern.
   */
  function describeScope(rule) {
    return rule.pathPattern === WHOLE_SITE ? t('wholeSite') : rule.pathPattern;
  }

  // ---------------------------------------------------------------- export / import

  /**
   * @param {Rule[]} rules
   * @returns {string}  JSON for a file.
   */
  function exportRules(rules) {
    return JSON.stringify({ format: EXPORT_FORMAT, schemaVersion: SCHEMA_VERSION, rules }, null, 2);
  }

  /**
   * Reads an exported file. Invalid rules are dropped and counted.
   * @param {string} json
   * @returns {{ rules: Rule[], dropped: number }}
   */
  function parseImport(json) {
    let data;
    try {
      data = JSON.parse(json);
    } catch {
      throw new Error(t('notJson'));
    }
    const list = Array.isArray(data) ? data : data?.rules;
    if (!Array.isArray(list)) throw new Error(t('noRulesInFile'));
    const rules = migrateRules(list);
    return { rules, dropped: list.length - rules.length };
  }

  /**
   * Adds imported rules; an imported rule replaces a stored one with the same id.
   * @param {Rule[]} existing
   * @param {Rule[]} imported
   * @returns {Rule[]}
   */
  function mergeRules(existing, imported) {
    const byId = new Map(existing.map((rule) => [rule.id, rule]));
    for (const rule of imported) byId.set(rule.id, rule);
    return [...byId.values()];
  }

  // ---------------------------------------------------------------- storage

  /** @returns {Promise<Rule[]>} */
  async function loadRules() {
    const stored = await chrome.storage.local.get(STORAGE_KEY);
    return migrateRules(stored[STORAGE_KEY]);
  }

  /** @param {Rule[]} rules */
  async function saveRules(rules) {
    await chrome.storage.local.set({ [STORAGE_KEY]: { schemaVersion: SCHEMA_VERSION, rules: migrateRules(rules) } });
  }

  /**
   * Adds the rule, or replaces the stored rule with the same id.
   * @param {Rule} rule
   */
  async function putRule(rule) {
    const valid = validRule(rule);
    if (!valid) throw new Error('The rule is incomplete.');
    await saveRules(mergeRules(await loadRules(), [valid]));
  }

  /** @param {string} id */
  async function deleteRule(id) {
    await saveRules((await loadRules()).filter((rule) => rule.id !== id));
  }

  /**
   * @param {() => void} callback
   * @returns {() => void}  Stops listening.
   */
  function onRulesChanged(callback) {
    /** @param {Record<string, chrome.storage.StorageChange>} changes @param {string} areaName */
    const listener = (changes, areaName) => {
      if (areaName === 'local' && STORAGE_KEY in changes) callback();
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }

  const api = {
    WHOLE_SITE,
    isIdLikeSegment,
    pathPatternFor,
    pathMatches,
    rulesForLocation,
    validMetric,
    validRule,
    migrateRules,
    newRuleId,
    describeReference,
    describeScope,
    exportRules,
    parseImport,
    mergeRules,
    loadRules,
    saveRules,
    putRule,
    deleteRule,
    onRulesChanged,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.rules = api;
  }
})(globalThis);
