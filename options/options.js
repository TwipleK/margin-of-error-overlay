// @ts-check
/**
 * Options page: settings that don't belong in the popup, and (milestone 5) all taught rules.
 */
'use strict';

(function () {
  const settingsStore = MarginOverlay.settings;
  const lowConfidence = /** @type {HTMLInputElement} */ (document.getElementById('show-low-confidence'));

  settingsStore.loadSettings().then((settings) => {
    lowConfidence.checked = settings.showLowConfidence;
  });
  lowConfidence.addEventListener('change', () => {
    settingsStore.saveSettings({ showLowConfidence: lowConfidence.checked });
  });
  settingsStore.onSettingsChanged((settings) => {
    lowConfidence.checked = settings.showLowConfidence;
  });
})();
