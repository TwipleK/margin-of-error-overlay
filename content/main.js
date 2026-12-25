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
  // "Scan once" could still race. The first one wins.
  if (overlay.started) return;
  overlay.started = true;

  /** Wait this long after the last page change before scanning again. */
  const QUIET_MS = 250;
  /** …but never longer than this while the page keeps changing. */
  const MAX_WAIT_MS = 1000;
  /** A partial re-scan yields to the page after this much work. */
  const SLICE_MS = 8;
  /** More changed parts than this, and one full scan is simpler and about as fast. */
  const MAX_PARTS = 40;
  /** How far up from a change a part reaches when it isn't in a known table or card. */
  const PART_LEVELS = 6;
  const TABLE_LIKE = 'table, [role="table"], [role="grid"], [role="treegrid"]';
  /** Fired on the page by a newer copy of these scripts; see "Extension reloads" below. */
  const REPLACED_EVENT = 'margin-of-error-overlay:replaced';

  const { MESSAGES } = overlay.messages;

  // ---------------------------------------------------------------- extension reloads
  //
  // When the extension is updated or reloaded, the scripts already in open
  // pages lose their connection to it but keep their marks. A new copy tells
  // them so before it starts, and they remove everything.
  document.dispatchEvent(new CustomEvent(REPLACED_EVENT));
  document.addEventListener(REPLACED_EVENT, onReplaced);

  function onReplaced() {
    if (isConnectedToExtension()) return;
    try {
      stop();
    } catch {
      // Replaced while still starting up: nothing was marked yet.
    }
  }

  /** False once the extension was reloaded or removed under this page. */
  function isConnectedToExtension() {
    try {
      return Boolean(chrome.runtime?.id);
    } catch {
      return false;
    }
  }

  let settings = await overlay.settings.loadSettings();
  let allRules = await overlay.rules.loadRules();
  /** The page the last full scan was for: many sites change the address without loading a new page. */
  let scannedPath = '';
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

  /** @returns {Rule[]}  The rules for the page's current address. */
  function pageRules() {
    return overlay.rules.rulesForLocation(allRules, location);
  }

  /** Bumped by every scan, so a partial scan that yielded knows when a newer one replaced it. */
  let generation = 0;

  /** @param {import('./annotate.js').ScanStatus} next */
  function report(next) {
    status = next;
    chrome.runtime.sendMessage({ type: MESSAGES.SET_BADGE, count: status.annotated }).catch(() => {});
  }

  /** Scans the whole page. */
  async function scan() {
    clearTimers();
    changed.clear();
    generation++;
    if (!isConnectedToExtension()) {
      stop();
      return status;
    }
    // While a site swaps its whole <body>, there may be none for a moment.
    if (!document.body) return status;
    scannedPath = location.pathname;
    const candidates = overlay.detect.detectCandidates(document.body, { settings, rules: pageRules() });
    report(overlay.annotate.replaceAll(candidates));
    return status;
  }

  /**
   * The parts of the page to scan again for these changed nodes, or null if
   * the whole page should be scanned.
   * @param {Iterable<Node>} nodes
   * @returns {Element[] | null}
   */
  function changedParts(nodes) {
    const containers = [...overlay.annotate.annotatedContainers()].filter((element) => element.isConnected);
    /** @type {Set<Element>} */
    const parts = new Set();
    for (const node of nodes) {
      let element = node instanceof Element ? node : node.parentElement;
      if (!element?.isConnected || overlay.overlay.isOverlayElement(element)) continue;
      // A known table or card is scanned whole; its outermost one wins.
      const known = containers.filter((container) => container.contains(element)).sort((a, b) => (a.contains(b) ? -1 : 1))[0];
      let part = known ?? element.closest(TABLE_LIKE);
      if (!part) {
        part = element;
        for (let level = 0; level < PART_LEVELS && part.parentElement && part.parentElement !== document.body; level++) part = part.parentElement;
      }
      if (part === document.body || part === document.documentElement) return null;
      parts.add(part);
    }
    // Parts inside other parts are covered by those.
    const outermost = [...parts].filter((part) => ![...parts].some((other) => other !== part && other.contains(part)));
    return outermost.length > MAX_PARTS ? null : outermost;
  }

  /** Lets the page run before continuing; idle time when the browser offers it. */
  function yieldToPage() {
    return new Promise((resolve) =>
      typeof requestIdleCallback === 'function' ? requestIdleCallback(() => resolve(undefined), { timeout: 100 }) : setTimeout(resolve, 0)
    );
  }

  /**
   * Scans only what changed since the last scan, in slices of about SLICE_MS.
   * Sorting or updating one table then costs that table, not the whole page.
   */
  async function scanChanges() {
    clearTimers();
    // On another page of the site other rules apply, so everything is looked at again.
    const parts = location.pathname === scannedPath ? changedParts(changed) : null;
    changed.clear();
    if (!parts) {
      await scan();
      return;
    }
    if (parts.length === 0) return;
    if (!isConnectedToExtension()) {
      stop();
      return;
    }
    const mine = ++generation;
    /** @type {Candidate[]} */
    const candidates = [];
    let sliceStart = performance.now();
    for (const part of parts) {
      if (performance.now() - sliceStart > SLICE_MS) {
        await yieldToPage();
        if (mine !== generation) return; // a newer scan took over
        sliceStart = performance.now();
      }
      if (part.isConnected) candidates.push(...overlay.detect.detectCandidates(part, { settings, rules: pageRules() }));
    }
    report(overlay.annotate.replaceWithin(parts, candidates));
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

  /** Nodes changed since the last scan. @type {Set<Node>} */
  const changed = new Set();

  // Sorting, paging and live updates re-render tables. Scanning on every
  // mutation would be wasteful, so changes are batched; hidden tabs wait.
  function scheduleScan() {
    if (document.hidden) return;
    clearTimeout(quietTimer);
    quietTimer = setTimeout(scanChanges, QUIET_MS);
    if (maxTimer === undefined) maxTimer = setTimeout(scanChanges, MAX_WAIT_MS);
  }

  let changedWhileHidden = false;
  const observer = new MutationObserver((records) => {
    const relevant = records.filter((record) => !isOwnOrInvisible(record));
    if (relevant.length === 0) return;
    for (const record of relevant) changed.add(record.target);
    if (document.hidden) changedWhileHidden = true;
    else scheduleScan();
  });

  /**
   * Changes in <head>, and our own overlay being added or removed, show no new numbers.
   * @param {MutationRecord} record
   * @returns {boolean}
   */
  function isOwnOrInvisible(record) {
    if (document.head?.contains(record.target)) return true;
    const moved = [...record.addedNodes, ...record.removedNodes];
    return record.target === document.documentElement && moved.every((node) => node instanceof Element && overlay.overlay.isOverlayElement(node));
  }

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

  const stopWatchingRules = overlay.rules.onRulesChanged(async () => {
    allRules = await overlay.rules.loadRules();
    scan();
  });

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
        overlay.teach.start({ editRuleId: message.editRuleId, onDone: () => {}, settings: () => settings });
        sendResponse({ ok: true });
        return false;
      default:
        return false;
    }
  }

  /** Removes everything, so the site looks as if the extension never ran. */
  function stop() {
    generation++;
    clearTimers();
    changed.clear();
    document.removeEventListener(REPLACED_EVENT, onReplaced);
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
  // <html> rather than <body>: some sites replace the whole <body> when you follow a link.
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  document.addEventListener('visibilitychange', onVisibilityChange);
  overlay.peek.start(() => settings);
})();
