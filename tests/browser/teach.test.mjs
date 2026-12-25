// @ts-check
/**
 * Teach mode end to end in Chrome: start it from the popup, click a WPA value
 * and its game count, save, and the whole column is marked. Then the rule shows
 * in the popup and on the options page, and deleting it removes the marks.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome, startPlayground, chromeWithPopup, chromePopupStatus, chromeExtensionErrors, extensionCopy, eventually, hoverValue } from './launch.mjs';

const OUTPUT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'output');
const pause = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** @param {import('puppeteer').Page} page */
const marks = (page) => page.evaluate(() => [...document.querySelectorAll('[data-moe]')].map((element) => element.textContent?.trim()));

test('Chrome: teaching a WPA column marks every row, and the rule can be deleted', async () => {
  const playground = await startPlayground();
  const copy = extensionCopy();
  const { browser, close } = await launchChrome({ extensionDir: copy.dir });
  try {
    const worker = await (await browser.waitForTarget((target) => target.type() === 'service_worker')).worker();
    await eventually(async () => (await worker?.evaluate(() => chrome.scripting.getRegisteredContentScripts()))?.length === 1);
    const page = await browser.newPage();
    await page.setViewport({ width: 900, height: 600 });
    await page.goto(playground.url.replace('playground.html', 'fixtures/11-wpa.html'));
    await pause(800); // the registered scripts have scanned by now
    assert.deepEqual(await marks(page), [], 'WPA is not detected by itself');

    await chromeWithPopup(browser, page, async (popup) => {
      await popup.waitForSelector('#teach:not([hidden])');
      await Promise.all([new Promise((resolve) => popup.once('close', resolve)), popup.click('#teach')]);
    });

    // A click while teaching must not reach the page.
    await page.evaluate(() => {
      document.body.addEventListener('click', () => ((/** @type {any} */ (window)).pageSawClick = true));
      const cell = /** @type {Element} */ (document.querySelector('#wpa tbody tr:nth-child(2) td:nth-child(2)'));
      const link = Object.assign(document.createElement('a'), { href: 'https://example.invalid/' });
      link.append(...cell.childNodes);
      cell.append(link);
    });
    await page.click('#wpa tbody tr:nth-child(2) td:nth-child(2) a');
    await pause(150);
    await page.click('#wpa tbody tr:nth-child(2) td:nth-child(3)');
    await pause(300);
    await page.screenshot({ path: path.join(OUTPUT_DIR, 'chrome-teach-form.png') });
    assert.equal(await page.evaluate(() => (/** @type {any} */ (window)).pageSawClick), undefined);
    assert.match(page.url(), /11-wpa\.html$/, 'the link did not open');

    // The name field has focus; Enter saves with the guessed settings (change around 0).
    await page.keyboard.press('Enter');
    await eventually(async () => (await marks(page)).length === 4);
    assert.deepEqual(await marks(page), ['+0.8', '−1.2', '+2.80', '−2.09']);

    const stored = await worker?.evaluate(() => chrome.storage.local.get('rules'));
    const [rule] = /** @type {any} */ (stored).rules.rules;
    assert.deepEqual(
      [rule.hostname, rule.rowSelector, rule.valuePath, rule.nPath, rule.metric],
      ['localhost', '#wpa > tbody > tr', ':scope > td:nth-of-type(2)', ':scope > td:nth-of-type(3)', { name: 'WPA', valueType: 'change', reference: 0, scale: 'percent' }]
    );

    await hoverValue(page, '#wpa [data-moe]', 2);
    await page.screenshot({ path: path.join(OUTPUT_DIR, 'chrome-teach-tooltip.png'), clip: { x: 0, y: 0, width: 520, height: 260 } });

    // The options page lists it too.
    const extensionOrigin = /** @type {string} */ (worker?.url()).replace(/^(chrome-extension:\/\/[^/]+).*$/, "$1");
    const options = await browser.newPage();
    await options.setViewport({ width: 760, height: 420 });
    await options.goto(`${extensionOrigin}/options/options.html`);
    await options.waitForSelector('#rule-table:not([hidden])');
    assert.deepEqual(
      await options.$$eval('#rule-rows td', (cells) => cells.map((cell) => cell.textContent)),
      ['localhost', '/tests/fixtures/11-wpa.html', 'WPA', '0', 'Delete']
    );
    await options.screenshot({ path: path.join(OUTPUT_DIR, 'chrome-options-rules.png') });
    await options.close();

    const popupState = await chromeWithPopup(browser, page, async (popup) => {
      await popup.waitForSelector('#rules:not([hidden])');
      await popup.screenshot({ path: path.join(OUTPUT_DIR, 'chrome-popup-rules.png') });
      const state = {
        line: await chromePopupStatus(popup),
        rules: await popup.$$eval('#rule-list li', (items) => items.map((item) => item.textContent)),
      };
      await popup.click('#rule-list li button:last-child'); // Delete
      await popup.waitForSelector('#rules[hidden]');
      return state;
    });
    // The default scope is "pages like this one": this page's path.
    assert.deepEqual(popupState, { line: '4 values found, 4 from your rules', rules: ['WPA/tests/fixtures/11-wpa.htmlEditDelete'] });
    await eventually(async () => (await marks(page)).length === 0);

    // Cards with the value right above its games, without labels: each click picks one number.
    await page.goto(playground.url.replace('playground.html', 'fixtures/19-wpa-cards.html'));
    await chromeWithPopup(browser, page, async (popup) => {
      await popup.waitForSelector('#teach:not([hidden])');
      await Promise.all([new Promise((resolve) => popup.once('close', resolve)), popup.click('#teach')]);
    });
    await page.click('.rune-card:nth-child(2) .rune-delta span');
    await pause(150);
    await page.click('.rune-card:nth-child(2) .rune-matchcount span');
    await pause(300);
    // No label on the page: signed values are offered as a change around 0.
    await page.keyboard.press('Enter');
    await eventually(async () => (await marks(page)).length === 3);
    assert.deepEqual(await marks(page), ['+0.10', '-1.33', '+0.67']);
    const cardRules = await worker?.evaluate(() => chrome.storage.local.get('rules'));
    assert.deepEqual((/** @type {any} */ (cardRules)).rules.rules[0].metric, { name: 'Change', valueType: 'change', reference: 0, scale: 'percent' });

    const reported = await chromeExtensionErrors(browser);
    assert.deepEqual(reported.runtimeErrors, []);
  } finally {
    await close();
    copy.remove();
    await playground.close();
  }
});
