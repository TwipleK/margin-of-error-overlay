// @ts-check
/**
 * Temporary popup for milestone 2: only "Scan this page once".
 * Milestone 3 replaces it with the real popup.
 */
'use strict';

(function () {
  const { MESSAGES } = MarginOverlay.messages;
  const button = /** @type {HTMLButtonElement} */ (document.getElementById('scan-once'));
  const result = /** @type {HTMLElement} */ (document.getElementById('result'));

  button.addEventListener('click', async () => {
    button.disabled = true;
    result.textContent = '';
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id === undefined) throw new Error('No active tab');
      const response = await chrome.runtime.sendMessage({ type: MESSAGES.SCAN_ONCE, tabId: tab.id });
      if (response?.error) throw new Error(response.error);
      const status = await chrome.tabs.sendMessage(tab.id, { type: MESSAGES.GET_STATUS });
      result.textContent = status?.annotated
        ? `${status.annotated} value${status.annotated === 1 ? '' : 's'} found`
        : 'No win rates found here';
    } catch (error) {
      result.textContent = `Can't scan this page: ${error instanceof Error ? error.message : error}`;
    } finally {
      button.disabled = false;
    }
  });
})();
