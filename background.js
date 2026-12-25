// @ts-check
/**
 * Background script. Chrome runs it as a service worker and Firefox as an event
 * page (both are listed under "background" in manifest.json), so it may only use
 * APIs that exist in both. Firefox loads the shared/ scripts itself (see
 * manifest.json); Chrome's service worker imports them here.
 *
 * Jobs:
 * - Keeps one content script registration per site the user switched on, in
 *   step with the granted host permissions. This lives here rather than in the
 *   popup because Firefox may close the popup while the permission prompt is open.
 * - "Scan this page once" and teach mode through activeTab.
 * - The toolbar badge and the Alt+Shift+M shortcut.
 */
'use strict';

if (typeof importScripts === 'function') {
  importScripts('shared/messages.js', 'shared/i18n.js', 'shared/content-files.js', 'shared/sites.js');
}

const { MESSAGES } = MarginOverlay.messages;
const { CONTENT_FILES } = MarginOverlay.contentFiles;
const sites = MarginOverlay.sites;

const BADGE_COLOR = '#6b7079';

// ------------------------------------------------------------------ injection

/**
 * Starts the content scripts in a tab, or scans again if they already run there.
 * @param {number} tabId
 */
async function injectOrRescan(tabId) {
  const [check] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => Boolean(/** @type {any} */ (globalThis).MarginOverlay?.started),
  });
  if (check?.result) {
    await chrome.tabs.sendMessage(tabId, { type: MESSAGES.RESCAN });
  } else {
    await chrome.scripting.executeScript({ target: { tabId }, files: CONTENT_FILES });
  }
}

/**
 * "Scan this page once": works through activeTab, so no lasting permission.
 * @param {number} tabId
 * @returns {Promise<{ ok: true }>}
 */
async function scanOnce(tabId) {
  await injectOrRescan(tabId);
  return { ok: true };
}

/**
 * Teach mode in a tab (through activeTab, like "Scan this page once"). Freshly
 * injected scripts need a moment before they listen, so the message is retried.
 * @param {number} tabId
 * @param {string | undefined} editRuleId  A stored rule to edit instead of teaching a new one.
 * @returns {Promise<{ ok: true }>}
 */
async function teach(tabId, editRuleId) {
  await injectOrRescan(tabId);
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    try {
      const response = await chrome.tabs.sendMessage(tabId, { type: MESSAGES.START_TEACH, editRuleId });
      if (response?.ok) return { ok: true };
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(MarginOverlay.i18n.t('pageNoResponse'));
}

// ------------------------------------------------------------------ per-site registrations

/**
 * @returns {Promise<string[]>}  Site patterns with a granted host permission.
 */
async function grantedSites() {
  const { origins = [] } = await chrome.permissions.getAll();
  return origins.filter(sites.isSitePattern);
}

/**
 * Makes the registered content scripts match the granted sites exactly.
 * Run on startup too: registrations don't survive restarts the same way in
 * both browsers.
 */
async function syncRegistrations() {
  const wanted = new Set(await grantedSites());
  const existing = (await chrome.scripting.getRegisteredContentScripts()).filter((s) => sites.isOurRegistration(s.id));

  const stale = existing.filter((s) => !s.matches || !wanted.has(s.matches[0])).map((s) => s.id);
  if (stale.length) await chrome.scripting.unregisterContentScripts({ ids: stale });

  const present = new Set(existing.filter((s) => !stale.includes(s.id)).map((s) => s.matches?.[0]));
  const missing = [...wanted].filter((pattern) => !present.has(pattern));
  if (missing.length) {
    await chrome.scripting.registerContentScripts(
      missing.map((pattern) => ({
        id: sites.registrationIdFor(pattern),
        matches: [pattern],
        js: CONTENT_FILES,
        runAt: /** @type {const} */ ('document_idle'),
        allFrames: false,
      }))
    );
  }
}

/**
 * @param {string} pattern
 * @returns {Promise<chrome.tabs.Tab[]>}
 */
function tabsOf(pattern) {
  return chrome.tabs.query({ url: pattern });
}

/** @param {string[]} patterns */
async function onSitesAdded(patterns) {
  await syncRegistrations();
  // Tabs that are already open don't get registered scripts until they reload.
  for (const pattern of patterns.filter(sites.isSitePattern)) {
    for (const tab of await tabsOf(pattern)) {
      if (tab.id !== undefined) injectOrRescan(tab.id).catch(() => {});
    }
  }
}

/** @param {string[]} patterns */
async function onSitesRemoved(patterns) {
  await syncRegistrations();
  for (const pattern of patterns.filter(sites.isSitePattern)) {
    for (const tab of await tabsOf(pattern)) {
      if (tab.id === undefined) continue;
      chrome.tabs.sendMessage(tab.id, { type: MESSAGES.DEACTIVATE }).catch(() => {});
      setBadge(tab.id, 0);
    }
  }
}

chrome.permissions.onAdded.addListener((permissions) => {
  onSitesAdded(permissions.origins ?? []).catch(console.error);
});
chrome.permissions.onRemoved.addListener((permissions) => {
  onSitesRemoved(permissions.origins ?? []).catch(console.error);
});
chrome.runtime.onStartup.addListener(() => {
  syncRegistrations().catch(console.error);
});
// After an install or update, open tabs of switched-on sites get the new scripts too.
// A first install also explains itself once.
chrome.runtime.onInstalled.addListener((details) => {
  grantedSites()
    .then(onSitesAdded)
    .catch(console.error);
  if (details.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('welcome/welcome.html') }).catch(console.error);
});

// ------------------------------------------------------------------ badge

/**
 * @param {number} tabId
 * @param {number} count
 */
function setBadge(tabId, count) {
  chrome.action.setBadgeText({ tabId, text: sites.badgeText(count) }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color: BADGE_COLOR }).catch(() => {});
  chrome.action.setBadgeTextColor?.({ tabId, color: '#ffffff' })?.catch(() => {});
}

// A new page in the tab starts without values; its content scripts set the badge again.
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading' && changeInfo.url) setBadge(tabId, 0);
});

// ------------------------------------------------------------------ shortcut

/**
 * Alt+Shift+M: switches the current site on or off. Turning it off always
 * works. Turning it on needs the permission prompt; Firefox allows that from a
 * shortcut, Chrome may refuse, and then the popup opens so the user can use the switch.
 * @param {chrome.tabs.Tab | undefined} tab
 */
async function toggleSite(tab) {
  const pattern = sites.sitePatternFor(tab?.url);
  if (!pattern) return;
  if (await chrome.permissions.contains({ origins: [pattern] })) {
    await chrome.permissions.remove({ origins: [pattern] });
    return;
  }
  try {
    await chrome.permissions.request({ origins: [pattern] });
  } catch {
    const action = /** @type {any} */ (chrome.action);
    if (typeof action.openPopup === 'function') await action.openPopup().catch(() => {});
  }
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'toggle-site') {
    const current = tab ? Promise.resolve(tab) : chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => t);
    current.then(toggleSite).catch(console.error);
  }
});

// ------------------------------------------------------------------ messages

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

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  /** @type {Promise<unknown> | null} */
  let work = null;
  switch (message?.type) {
    case MESSAGES.SCAN_ONCE:
      work = scanOnce(message.tabId);
      break;
    case MESSAGES.TEACH:
      work = teach(message.tabId, message.editRuleId);
      break;
    case MESSAGES.GET_ENVIRONMENT:
      work = environment();
      break;
    case MESSAGES.SET_BADGE:
      if (sender.tab?.id !== undefined) setBadge(sender.tab.id, Number(message.count));
      return false;
  }
  if (!work) return false;
  work.then(sendResponse, (error) => sendResponse({ error: String(error?.message ?? error) }));
  return true; // keeps sendResponse valid until the promise settles (Chrome needs this)
});
