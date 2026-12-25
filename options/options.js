// @ts-check
/**
 * Options page: every taught rule (with delete, export and import) and the
 * settings that don't belong in the popup. Editing a rule happens on its site,
 * from the popup, where the preview can show real values.
 */
'use strict';

(function () {
  const settingsStore = MarginOverlay.settings;
  const rulesStore = MarginOverlay.rules;
  const { t, plural, translatePage } = MarginOverlay.i18n;
  const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

  // ---------------------------------------------------------------- rules

  const table = $('rule-table');
  const rows = $('rule-rows');
  const empty = $('no-rules');
  const message = $('rules-message');
  const exportButton = /** @type {HTMLButtonElement} */ ($('export'));
  const fileInput = /** @type {HTMLInputElement} */ ($('import-file'));

  /**
   * @param {string} tag
   * @param {string} text
   */
  function cell(tag, text) {
    return Object.assign(document.createElement(tag), { textContent: text });
  }

  async function renderRules() {
    const rules = (await rulesStore.loadRules()).sort((a, b) => a.hostname.localeCompare(b.hostname) || a.createdAt - b.createdAt);
    table.hidden = rules.length === 0;
    empty.hidden = rules.length > 0;
    exportButton.disabled = rules.length === 0;
    rows.replaceChildren(
      ...rules.map((rule) => {
        const row = document.createElement('tr');
        const pages = document.createElement('td');
        if (rule.pathPattern === rulesStore.WHOLE_SITE) pages.textContent = t('wholeSite');
        else pages.append(cell('code', rule.pathPattern));
        const remove = cell('button', t('delete'));
        Object.assign(remove, { type: 'button', className: 'link' });
        remove.setAttribute('aria-label', t('deleteRuleLabel', rule.metric.name, rule.hostname));
        remove.addEventListener('click', async () => {
          await rulesStore.deleteRule(rule.id);
          message.textContent = t('deleted', rule.metric.name);
        });
        const actions = document.createElement('td');
        actions.append(remove);
        row.append(cell('td', rule.hostname), pages, cell('td', rule.metric.name), cell('td', rulesStore.describeReference(rule.metric)), actions);
        return row;
      })
    );
  }

  exportButton.addEventListener('click', async () => {
    const json = rulesStore.exportRules(await rulesStore.loadRules());
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: 'margin-of-error-rules.json' });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  $('import').addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const { rules, dropped } = rulesStore.parseImport(await file.text());
      await rulesStore.saveRules(rulesStore.mergeRules(await rulesStore.loadRules(), rules));
      message.textContent = plural('imported', rules.length) + (dropped ? ` ${plural('dropped', dropped)}` : '');
    } catch (error) {
      message.textContent = t('importFailed', error instanceof Error ? error.message : String(error));
    }
  });

  translatePage(document);
  document.title = t('optionsTitle');
  rulesStore.onRulesChanged(renderRules);
  renderRules();

  // ---------------------------------------------------------------- settings

  const confidenceInput = /** @type {HTMLInputElement} */ ($('confidence'));
  const minSampleInput = /** @type {HTMLInputElement} */ ($('min-sample'));
  const lowConfidence = $('show-low-confidence');
  const settingsMessage = $('settings-message');

  /** @param {Settings} settings */
  function renderSettings(settings) {
    if (settings.theme === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = settings.theme;
    if (document.activeElement !== confidenceInput) confidenceInput.value = String(settings.confidence);
    if (document.activeElement !== minSampleInput) minSampleInput.value = String(settings.minSample);
    lowConfidence.setAttribute('aria-checked', String(settings.showLowConfidence));
    for (const input of document.querySelectorAll('input[type="radio"]')) {
      const radio = /** @type {HTMLInputElement} */ (input);
      radio.checked = String(/** @type {any} */ (settings)[radio.name]) === radio.value;
    }
  }

  /** @param {Partial<Settings>} patch */
  async function save(patch) {
    settingsMessage.textContent = '';
    renderSettings(await settingsStore.saveSettings(patch));
  }

  /**
   * Saves a number field, or puts the stored number back if the typed one can't be used.
   * @param {HTMLInputElement} input
   * @param {'confidence' | 'minSample'} name
   */
  function connectNumber(input, name) {
    input.addEventListener('change', async () => {
      if (input.value !== '' && input.validity.valid) await save({ [name]: Number(input.value) });
      input.value = String((await settingsStore.loadSettings())[name]);
    });
  }
  connectNumber(confidenceInput, 'confidence');
  connectNumber(minSampleInput, 'minSample');

  for (const input of document.querySelectorAll('input[type="radio"]')) {
    input.addEventListener('change', () => {
      const { name, value } = /** @type {HTMLInputElement} */ (input);
      save({ [name]: name === 'decimals' && value !== 'auto' ? Number(value) : value });
    });
  }

  lowConfidence.addEventListener('click', () => save({ showLowConfidence: lowConfidence.getAttribute('aria-checked') !== 'true' }));

  // Undo instead of "Are you sure?": nothing is lost, and nobody has to read a question.
  $('reset').addEventListener('click', async () => {
    const before = await settingsStore.loadSettings();
    await save({ ...settingsStore.DEFAULT_SETTINGS });
    const undo = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: t('undo') });
    undo.addEventListener('click', () => save(before));
    settingsMessage.replaceChildren(`${t('resetDone')} `, undo);
  });

  settingsStore.loadSettings().then(renderSettings);
  settingsStore.onSettingsChanged(renderSettings);
})();
