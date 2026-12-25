// @ts-check
/**
 * The page shown once after installing. It loads the real content scripts, so
 * its table shows exactly what the extension does on a stats site.
 */
'use strict';

(async function () {
  const { t, translatePage } = MarginOverlay.i18n;
  translatePage(document);
  document.title = t('extName');

  const { lang } = document.documentElement;
  for (const cell of document.querySelectorAll('td[data-percent]')) {
    const format = new Intl.NumberFormat(lang, { style: 'percent', minimumFractionDigits: 1 });
    cell.textContent = format.format(Number(cell.getAttribute('data-percent')) / 100);
  }
  for (const cell of document.querySelectorAll('td[data-count]')) {
    cell.textContent = new Intl.NumberFormat(lang).format(Number(cell.getAttribute('data-count')));
  }

  const { theme } = /** @type {{ theme?: string }} */ (await chrome.storage.sync.get('theme'));
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;

  // In order, one after the other: each file builds on the ones before it.
  for (const file of MarginOverlay.contentFiles.CONTENT_FILES) {
    const script = document.createElement('script');
    script.src = chrome.runtime.getURL(file);
    script.async = false;
    document.body.append(script);
  }
})();
