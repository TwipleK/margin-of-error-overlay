// @ts-check
/**
 * Bootstraps the content scripts: loads settings, runs the first scan and
 * answers messages from the popup and background.
 *
 * Loaded last; every other content script has attached itself to
 * globalThis.MarginOverlay by now.
 */
(async function main() {
  'use strict';

  const overlay = MarginOverlay;
  // The background checks this before injecting, but a registered script and a
  // "Scan this page once" could still race. The first one wins.
  if (overlay.started) return;
  overlay.started = true;

  const { MESSAGES } = overlay.messages;
  const settings = await overlay.settings.loadSettings();
  const environment = await requestEnvironment();

  /** @type {import('./annotate.js').ScanStatus} */
  let status = { annotated: 0, skipped: 0, byStrategy: { rule: 0, table: 0, proximity: 0 } };

  /**
   * Facts only the background can read; see background.js.
   * @returns {Promise<{ highlightDecoration: boolean }>}
   */
  async function requestEnvironment() {
    try {
      const response = await chrome.runtime.sendMessage({ type: MESSAGES.GET_ENVIRONMENT });
      if (response && typeof response.highlightDecoration === 'boolean') return response;
    } catch {
      // No answer: assume a current browser.
    }
    return { highlightDecoration: true };
  }

  function scan() {
    const candidates = overlay.detect.detectCandidates(document.body, { settings });
    status = overlay.annotate.replaceAll(candidates);
  }

  overlay.annotate.init({ settings, environment });
  scan();

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    switch (message?.type) {
      case MESSAGES.RESCAN:
        scan();
        sendResponse(status);
        return false;
      case MESSAGES.GET_STATUS:
        sendResponse(status);
        return false;
      default:
        return false;
    }
  });
})();
