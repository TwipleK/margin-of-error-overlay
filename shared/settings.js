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
 * @property {90 | 95 | 99} confidence  Confidence level of every interval, in percent.
 * @property {number} winRateReference  What automatically detected win rates are compared against, in percent (50 = 50%). Taught rules keep their own reference.
 * @property {boolean} dimInconclusive  Dim values whose interval includes the reference.
 * @property {'simple' | 'detailed'} tooltipStyle  simple: only "±3.1%". detailed: value, interval bar and verdict.
 * @property {string} peekKey  KeyboardEvent.key that shows the ± badges while held.
 * @property {boolean} showLowConfidence  Debug: also mark matches with confidence 0.4–0.7.
 */

(function (root) {
  'use strict';

  const SCHEMA_VERSION = 1;
  /** Keys offered for peek mode, as KeyboardEvent.key names. */
  const PEEK_KEYS = ['Alt', 'Shift', 'Control'];

  /** @type {Readonly<Settings>} */
  const DEFAULT_SETTINGS = Object.freeze({
    schemaVersion: SCHEMA_VERSION,
    confidence: 95,
    winRateReference: 50,
    dimInconclusive: true,
    tooltipStyle: 'simple',
    peekKey: 'Alt',
    showLowConfidence: false,
  });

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
      confidence: s.confidence === 90 || s.confidence === 95 || s.confidence === 99 ? s.confidence : DEFAULT_SETTINGS.confidence,
      winRateReference:
        typeof s.winRateReference === 'number' && s.winRateReference > 0 && s.winRateReference < 100
          ? s.winRateReference
          : DEFAULT_SETTINGS.winRateReference,
      dimInconclusive: typeof s.dimInconclusive === 'boolean' ? s.dimInconclusive : DEFAULT_SETTINGS.dimInconclusive,
      tooltipStyle: s.tooltipStyle === 'detailed' ? 'detailed' : 'simple',
      peekKey: PEEK_KEYS.includes(/** @type {string} */ (s.peekKey)) ? /** @type {string} */ (s.peekKey) : DEFAULT_SETTINGS.peekKey,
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

  const api = { DEFAULT_SETTINGS, SCHEMA_VERSION, PEEK_KEYS, migrateSettings, loadSettings, saveSettings, onSettingsChanged };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.settings = api;
  }
})(globalThis);
