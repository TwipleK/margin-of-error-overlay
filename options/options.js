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
        if (rule.pathPattern === rulesStore.WHOLE_SITE) pages.textContent = 'Whole site';
        else pages.append(cell('code', rule.pathPattern));
        const remove = cell('button', 'Delete');
        Object.assign(remove, { type: 'button', className: 'link' });
        remove.setAttribute('aria-label', `Delete ${rule.metric.name} on ${rule.hostname}`);
        remove.addEventListener('click', async () => {
          await rulesStore.deleteRule(rule.id);
          message.textContent = `Deleted "${rule.metric.name}".`;
        });
        const actions = document.createElement('td');
        actions.append(remove);
        row.append(cell('td', rule.hostname), pages, cell('td', rule.metric.name), cell('td', rulesStore.describeReference(rule.metric).replace(/^compared with /, '')), actions);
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
      message.textContent =
        `Imported ${rules.length} rule${rules.length === 1 ? '' : 's'}.` + (dropped ? ` Skipped ${dropped} that ${dropped === 1 ? "wasn't" : "weren't"} complete.` : '');
    } catch (error) {
      message.textContent = `Couldn't import: ${error instanceof Error ? error.message : error}`;
    }
  });

  rulesStore.onRulesChanged(renderRules);
  renderRules();

  // ---------------------------------------------------------------- settings

  const lowConfidence = /** @type {HTMLInputElement} */ ($('show-low-confidence'));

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
