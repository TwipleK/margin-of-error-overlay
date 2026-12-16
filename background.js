// @ts-check
/**
 * Background script. Chrome runs it as a service worker and Firefox as an event
 * page (both are listed under "background" in manifest.json), so it may only use
 * APIs that exist in both. Firefox loads the shared/ scripts itself (see
 * manifest.json); Chrome's service worker imports them here.
 *
 * Per-site activation and the toolbar badge are added in milestone 3.
 */
'use strict';

if (typeof importScripts === 'function') importScripts('shared/messages.js', 'shared/content-files.js');

const { MESSAGES } = MarginOverlay.messages;
const { CONTENT_FILES } = MarginOverlay.contentFiles;

/**
 * "Scan this page once": inject the content scripts into one tab via activeTab,
 * without a lasting permission. If they're already there, scan again instead.
 * @param {number} tabId
 * @returns {Promise<{ ok: true }>}
 */
async function scanOnce(tabId) {
  const [check] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => Boolean(/** @type {any} */ (globalThis).MarginOverlay?.started),
  });
  if (check?.result) {
    await chrome.tabs.sendMessage(tabId, { type: MESSAGES.RESCAN });
  } else {
    await chrome.scripting.executeScript({ target: { tabId }, files: CONTENT_FILES });
  }
  return { ok: true };
}

/**
 * Facts content scripts can't read themselves. Firefox draws underlines with the
 * Highlight API only from version 146 (it has the API from 140), and only the
 * background can ask Firefox for its version. Chrome has supported both since 105.
 * @returns {Promise<{ highlightDecoration: boolean }>}
 */
async function environment() {
  const runtime = /** @type {any} */ (chrome.runtime);
  if (typeof runtime.getBrowserInfo !== 'function') return { highlightDecoration: true };
  const info = await runtime.getBrowserInfo();
  return { highlightDecoration: parseInt(info.version, 10) >= 146 };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  /** @type {Promise<unknown> | null} */
  let work = null;
  switch (message?.type) {
    case MESSAGES.SCAN_ONCE:
      work = scanOnce(message.tabId);
      break;
    case MESSAGES.GET_ENVIRONMENT:
      work = environment();
      break;
  }
  if (!work) return false;
  work.then(sendResponse, (error) => sendResponse({ error: String(error?.message ?? error) }));
  return true; // keeps sendResponse valid until the promise settles (Chrome needs this)
});
