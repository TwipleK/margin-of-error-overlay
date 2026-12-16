// @ts-check
/**
 * Bootstraps the content scripts: loads settings, runs the first scan, keeps
 * the marks up to date while the page changes and answers messages from the
 * popup and background.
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

  /** Wait this long after the last page change before scanning again. */
  const QUIET_MS = 250;
  /** …but never longer than this while the page keeps changing. */
  const MAX_WAIT_MS = 1000;

  const { MESSAGES } = overlay.messages;
  let settings = await overlay.settings.loadSettings();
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

  async function scan() {
    clearTimers();
    const rules = overlay.rules.rulesForLocation(await overlay.rules.loadRules(), location);
    const candidates = overlay.detect.detectCandidates(document.body, { settings, rules });
    status = overlay.annotate.replaceAll(candidates);
    chrome.runtime.sendMessage({ type: MESSAGES.SET_BADGE, count: status.annotated }).catch(() => {});
    return status;
  }

  // ---------------------------------------------------------------- page changes

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let quietTimer;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let maxTimer;

  function clearTimers() {
    clearTimeout(quietTimer);
    clearTimeout(maxTimer);
    quietTimer = maxTimer = undefined;
  }

  // Sorting, paging and live updates re-render tables. Scanning on every
  // mutation would be wasteful, so changes are batched; hidden tabs wait.
  function scheduleScan() {
    if (document.hidden) return;
    clearTimeout(quietTimer);
    quietTimer = setTimeout(scan, QUIET_MS);
    if (maxTimer === undefined) maxTimer = setTimeout(scan, MAX_WAIT_MS);
  }

  let changedWhileHidden = false;
  const observer = new MutationObserver(() => {
    if (document.hidden) changedWhileHidden = true;
    else scheduleScan();
  });

  function onVisibilityChange() {
    if (!document.hidden && changedWhileHidden) {
      changedWhileHidden = false;
      scheduleScan();
    }
  }

  // ---------------------------------------------------------------- lifecycle

  const stopWatchingSettings = overlay.settings.onSettingsChanged((next) => {
    settings = next;
    overlay.peek.hide();
    overlay.annotate.updateSettings(next);
    scan();
  });

  const stopWatchingRules = overlay.rules.onRulesChanged(() => scan());

  /**
   * @param {any} message
   * @param {chrome.runtime.MessageSender} _sender
   * @param {(response?: any) => void} sendResponse
   */
  function onMessage(message, _sender, sendResponse) {
    switch (message?.type) {
      case MESSAGES.RESCAN:
        scan().then(sendResponse);
        return true;
      case MESSAGES.GET_STATUS:
        sendResponse(status);
        return false;
      case MESSAGES.DEACTIVATE:
        stop();
        sendResponse({ ok: true });
        return false;
      case MESSAGES.START_TEACH:
        overlay.teach.start({ editRuleId: message.editRuleId, onDone: () => scan(), settings: () => settings });
        sendResponse({ ok: true });
        return false;
      default:
        return false;
    }
  }

  /** Removes everything, so the site looks as if the extension never ran. */
  function stop() {
    clearTimers();
    observer.disconnect();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    stopWatchingSettings();
    stopWatchingRules();
    overlay.teach.cancel();
    chrome.runtime.onMessage.removeListener(onMessage);
    overlay.peek.stop();
    overlay.annotate.destroy();
    overlay.started = false;
  }

  chrome.runtime.onMessage.addListener(onMessage);
  overlay.annotate.init({ settings, environment });
  await scan();
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  document.addEventListener('visibilitychange', onVisibilityChange);
  overlay.peek.start(() => settings);
})();
