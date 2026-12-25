// @ts-check
/**
 * User settings: defaults, validation/migration and storage access.
 *
 * Settings live in chrome.storage.sync (small, follows the user's browser
 * profile). Taught rules are stored separately in chrome.storage.local.
 */

/**
 * @typedef {object} Settings
 * @property {number} schemaVersion
 * @property {number} confidence  Confidence level of every interval, in percent: 50 to 99.9.
 * @property {number} winRateReference  What automatically detected win rates are compared against, in percent (50 = 50%). Taught rules keep their own reference.
 * @property {boolean} dimInconclusive  Dim values whose interval includes the reference.
 * @property {'simple' | 'detailed'} tooltipStyle  simple: only "±3.1%". detailed: value, interval bar and verdict.
 * @property {string} peekKey  KeyboardEvent.key that shows the ± badges while held.
 * @property {'auto' | 'light' | 'dark'} theme  auto: tooltips match the page, the extension's own pages match the system.
 * @property {'auto' | 0 | 1 | 2} decimals  Decimals of margins and ranges, in percentage points. auto: like the page.
 * @property {number} minSample  Warn about samples smaller than this many games. 0 never warns.
 * @property {boolean} showLowConfidence  Debug: also mark matches with confidence 0.4–0.7.
 */

(function (root) {
  'use strict';

  const SCHEMA_VERSION = 1;
  /** Keys offered for peek mode, as KeyboardEvent.key names. */
  const PEEK_KEYS = ['Alt', 'Shift', 'Control'];
  const MIN_CONFIDENCE = 50;
  const MAX_CONFIDENCE = 99.9;
  const MAX_MIN_SAMPLE = 1000000;

  /** @type {Readonly<Settings>} */
  const DEFAULT_SETTINGS = Object.freeze({
    schemaVersion: SCHEMA_VERSION,
    confidence: 95,
    winRateReference: 50,
    dimInconclusive: true,
    tooltipStyle: 'simple',
    peekKey: 'Alt',
    theme: 'auto',
    decimals: 'auto',
    minSample: 100,
    showLowConfidence: false,
  });

  /**
   * @param {unknown} value
   * @param {number} min
   * @param {number} max
   * @returns {value is number}
   */
  function isBetween(value, min, max) {
    return typeof value === 'number' && value >= min && value <= max;
  }

  /**
   * Turns whatever is in storage into valid current settings. Unknown or invalid
   * values fall back to the defaults, so a corrupt or old entry can't break a page.
   * @param {Record<string, unknown>} stored
   * @returns {Settings}
   */
  function migrateSettings(stored) {
    const s = stored || {};
    return {
      schemaVersion: SCHEMA_VERSION,
      confidence: isBetween(s.confidence, MIN_CONFIDENCE, MAX_CONFIDENCE) ? Math.round(s.confidence * 10) / 10 : DEFAULT_SETTINGS.confidence,
      winRateReference:
        typeof s.winRateReference === 'number' && s.winRateReference > 0 && s.winRateReference < 100
          ? s.winRateReference
          : DEFAULT_SETTINGS.winRateReference,
      dimInconclusive: typeof s.dimInconclusive === 'boolean' ? s.dimInconclusive : DEFAULT_SETTINGS.dimInconclusive,
      tooltipStyle: s.tooltipStyle === 'detailed' ? 'detailed' : 'simple',
      peekKey: PEEK_KEYS.includes(/** @type {string} */ (s.peekKey)) ? /** @type {string} */ (s.peekKey) : DEFAULT_SETTINGS.peekKey,
      theme: s.theme === 'light' || s.theme === 'dark' ? s.theme : 'auto',
      decimals: s.decimals === 0 || s.decimals === 1 || s.decimals === 2 ? s.decimals : 'auto',
      minSample: isBetween(s.minSample, 0, MAX_MIN_SAMPLE) ? Math.round(s.minSample) : DEFAULT_SETTINGS.minSample,
      showLowConfidence: s.showLowConfidence === true,
    };
  }

  /**
   * @returns {Promise<Settings>}
   */
  async function loadSettings() {
    return migrateSettings(await chrome.storage.sync.get(null));
  }

  /**
   * Saves a partial update, validated like everything read from storage.
   * @param {Partial<Settings>} patch
   * @returns {Promise<Settings>}
   */
  async function saveSettings(patch) {
    const next = migrateSettings({ ...(await loadSettings()), ...patch });
    await chrome.storage.sync.set(next);
    return next;
  }

  /**
   * Calls back with the new settings whenever they change, in any tab or the popup.
   * @param {(settings: Settings) => void} callback
   * @returns {() => void}  Stops listening.
   */
  function onSettingsChanged(callback) {
    /** @param {Record<string, chrome.storage.StorageChange>} _changes @param {string} areaName */
    const listener = (_changes, areaName) => {
      if (areaName === 'sync') loadSettings().then(callback);
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }

  const api = { DEFAULT_SETTINGS, SCHEMA_VERSION, PEEK_KEYS, MIN_CONFIDENCE, MAX_CONFIDENCE, migrateSettings, loadSettings, saveSettings, onSettingsChanged };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.settings = api;
  }
})(globalThis);
