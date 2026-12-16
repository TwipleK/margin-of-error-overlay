// @ts-check
/**
 * The toolbar popup: the per-site switch, "Scan this page once", teach mode
 * and this site's rules, the status line and the settings.
 */
'use strict';

(function () {
  const { MESSAGES } = MarginOverlay.messages;
  const settingsStore = MarginOverlay.settings;
  const sites = MarginOverlay.sites;
  const rulesStore = MarginOverlay.rules;

  /** How long to wait for a freshly started page to report its status. */
  const STATUS_WAIT_MS = 4000;

  const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const siteLabel = $('site-label');
  const siteSwitch = /** @type {HTMLButtonElement} */ ($('site-switch'));
  const statusLine = $('status');
  const scanButton = /** @type {HTMLButtonElement} */ ($('scan-once'));
  const teachButton = /** @type {HTMLButtonElement} */ ($('teach'));
  const rulesBlock = $('rules');
  const ruleList = $('rule-list');
  const referenceInput = /** @type {HTMLInputElement} */ ($('reference'));
  const dimSwitch = /** @type {HTMLButtonElement} */ ($('dim'));

  /** @type {chrome.tabs.Tab | undefined} */
  let tab;
  /** @type {string | null} */
  let pattern = null;
  let active = false;

  // ---------------------------------------------------------------- site

  /** @param {boolean} on */
  function renderSite(on) {
    active = on;
    siteSwitch.setAttribute('aria-checked', String(on));
    scanButton.hidden = on || !pattern;
    teachButton.hidden = !pattern;
  }

  /**
   * @param {import('../content/annotate.js').ScanStatus | null} status
   */
  function renderStatus(status) {
    if (!status) {
      statusLine.hidden = true;
      return;
    }
    statusLine.hidden = false;
    const found = status.annotated;
    statusLine.classList.toggle('empty', found === 0);
    const fromRules = status.byStrategy.rule;
    statusLine.textContent =
      found === 0
        ? 'No win rates found on this page.'
        : `${found} value${found === 1 ? '' : 's'} found` + (fromRules ? `, ${fromRules} from your rules` : '');
  }

  /** @param {string} text */
  function renderError(text) {
    statusLine.hidden = false;
    statusLine.classList.add('empty');
    statusLine.textContent = text;
  }

  /**
   * The content scripts' status, or null if they don't run in the tab.
   * @returns {Promise<import('../content/annotate.js').ScanStatus | null>}
   */
  async function readStatus() {
    if (tab?.id === undefined) return null;
    try {
      return (await chrome.tabs.sendMessage(tab.id, { type: MESSAGES.GET_STATUS })) ?? null;
    } catch {
      return null; // no content script in this tab
    }
  }

  /** Polls until the tab's content scripts answer, for right after they were started. */
  async function waitForStatus() {
    const started = Date.now();
    while (Date.now() - started < STATUS_WAIT_MS) {
      const status = await readStatus();
      if (status) return status;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    return null;
  }

  /** Scans again and returns the new status, or null without content scripts. */
  async function rescan() {
    if (tab?.id === undefined) return null;
    try {
      return (await chrome.tabs.sendMessage(tab.id, { type: MESSAGES.RESCAN })) ?? null;
    } catch {
      return null;
    }
  }

  siteSwitch.addEventListener('click', async () => {
    if (!pattern) return;
    const origins = [pattern];
    if (active) {
      await chrome.permissions.remove({ origins });
      renderSite(false);
      renderStatus(null);
      return;
    }
    // request() must be the first await: it needs the click's user gesture.
    let granted = false;
    try {
      granted = await chrome.permissions.request({ origins });
    } catch (error) {
      renderError(`Can't switch on here: ${error instanceof Error ? error.message : error}`);
      return;
    }
    if (!granted) return;
    renderSite(true);
    // The background injects the scripts into this tab (see background.js).
    renderStatus(await waitForStatus());
  });

  scanButton.addEventListener('click', async () => {
    if (tab?.id === undefined) return;
    scanButton.disabled = true;
    try {
      const response = await chrome.runtime.sendMessage({ type: MESSAGES.SCAN_ONCE, tabId: tab.id });
      if (response?.error) throw new Error(response.error);
      renderStatus(await waitForStatus());
    } catch (error) {
      renderError(`Can't scan this page: ${error instanceof Error ? error.message : error}`);
    } finally {
      scanButton.disabled = false;
    }
  });

  // ---------------------------------------------------------------- teach + rules

  /**
   * Teach mode runs in the page; the popup closes, because the next click goes to the page anyway.
   * @param {string} [editRuleId]
   */
  async function startTeach(editRuleId) {
    if (tab?.id === undefined) return;
    teachButton.disabled = true;
    try {
      const response = await chrome.runtime.sendMessage({ type: MESSAGES.TEACH, tabId: tab.id, editRuleId });
      if (response?.error) throw new Error(response.error);
      window.close();
    } catch (error) {
      renderError(`Can't teach on this page: ${error instanceof Error ? error.message : error}`);
    } finally {
      teachButton.disabled = false;
    }
  }

  teachButton.addEventListener('click', () => startTeach());

  /**
   * @param {string} text
   * @param {() => void} onClick
   */
  function linkButton(text, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'link';
    button.textContent = text;
    button.addEventListener('click', onClick);
    return button;
  }

  async function renderRules() {
    const host = pattern && sites.hostOfPattern(pattern);
    const rules = host ? (await rulesStore.loadRules()).filter((rule) => rule.hostname === host) : [];
    rulesBlock.hidden = rules.length === 0;
    ruleList.replaceChildren(
      ...rules.map((rule) => {
        const item = document.createElement('li');
        const name = Object.assign(document.createElement('span'), { className: 'rule-name', textContent: rule.metric.name });
        const scope = Object.assign(document.createElement('span'), { className: 'rule-scope', textContent: rulesStore.describeScope(rule) });
        item.append(
          name,
          scope,
          linkButton('Edit', () => startTeach(rule.id)),
          linkButton('Delete', async () => {
            await rulesStore.deleteRule(rule.id);
            renderRules();
            renderStatus(await rescan());
          })
        );
        return item;
      })
    );
  }

  $('open-options').addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });

  async function initSite() {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    pattern = sites.sitePatternFor(tab?.url);
    if (!pattern) {
      siteLabel.textContent = "Can't run on this page";
      siteSwitch.disabled = true;
      renderSite(false);
      return;
    }
    siteLabel.replaceChildren('Active on ', Object.assign(document.createElement('b'), { textContent: sites.hostOfPattern(pattern) }));
    renderSite(await chrome.permissions.contains({ origins: [pattern] }));
    renderStatus(await readStatus());
    await renderRules();
  }

  // ---------------------------------------------------------------- settings

  /** @param {Settings} settings */
  function renderSettings(settings) {
    for (const input of document.querySelectorAll('input[type="radio"]')) {
      const radio = /** @type {HTMLInputElement} */ (input);
      radio.checked = String(/** @type {any} */ (settings)[radio.name]) === radio.value;
    }
    if (document.activeElement !== referenceInput) referenceInput.value = String(settings.winRateReference);
    dimSwitch.setAttribute('aria-checked', String(settings.dimInconclusive));
  }

  /** @param {Partial<Settings>} patch */
  async function save(patch) {
    renderSettings(await settingsStore.saveSettings(patch));
  }

  for (const input of document.querySelectorAll('input[type="radio"]')) {
    input.addEventListener('change', () => {
      const radio = /** @type {HTMLInputElement} */ (input);
      save({ [radio.name]: radio.name === 'confidence' ? Number(radio.value) : radio.value });
    });
  }

  referenceInput.addEventListener('change', () => {
    const value = Number(referenceInput.value.replace(',', '.'));
    if (referenceInput.validity.valid && value > 0 && value < 100) save({ winRateReference: value });
    else settingsStore.loadSettings().then((settings) => (referenceInput.value = String(settings.winRateReference)));
  });

  dimSwitch.addEventListener('click', () => {
    save({ dimInconclusive: dimSwitch.getAttribute('aria-checked') !== 'true' });
  });

  // Macs call the Alt key Option.
  if (/Mac/.test(navigator.platform)) $('peek-alt').textContent = 'Option';

  // ---------------------------------------------------------------- start

  settingsStore.loadSettings().then(renderSettings);
  initSite().catch((error) => renderError(String(error?.message ?? error)));
})();
