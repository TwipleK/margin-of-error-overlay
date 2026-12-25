// @ts-check
/**
 * Switching a site on: the content scripts run by themselves, follow page
 * changes and setting changes, set the badge, and go away when switched off.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  launchChrome,
  launchFirefox,
  startPlayground,
  chromeWithPopup,
  chromePopupStatus,
  chromeExtensionErrors,
  firefoxInPopup,
  firefoxExtensionErrors,
  extensionCopy,
  markedValues,
  eventually,
} from './launch.mjs';

const TOTAL = 60;
const SORTED_RESORT_TABLE = ['58.3%', '54.6%', '51.8%', '46.1%'];

/** @param {import('puppeteer').Page} page */
const countMarks = (page) => page.evaluate(() => document.querySelectorAll('[data-moe]').length);

/**
 * Opacity of Ahri's 51.8% in the first table, which is too close to call.
 * @param {import('puppeteer').Page} page
 */
const dimmedOpacity = (page) =>
  page.evaluate(() => getComputedStyle(/** @type {Element} */ (document.querySelector('#plain tbody td:nth-child(3)'))).opacity);

/**
 * What every browser must do once the site is on and the page is scanned.
 * @param {import('puppeteer').Page} page
 * @param {(patch: Partial<Settings>) => Promise<void>} storeSettings
 */
async function checkLivePage(page, storeSettings) {
  // The site re-sorts its table: the new rows are marked, in their new order.
  await page.click('#sort');
  await eventually(async () => {
    const marked = await markedValues(page);
    return JSON.stringify(marked['10-resort.html']) === JSON.stringify(SORTED_RESORT_TABLE);
  });

  // The site changes numbers in place: still marked, nothing doubled.
  await page.click('#update');
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(await countMarks(page), TOTAL);
  const shown = await page.$$eval('#resort tbody td:nth-child(2)', (cells) => cells.map((cell) => cell.textContent?.trim()));
  assert.deepEqual((await markedValues(page))['10-resort.html'], shown, 'the marks are on the new numbers');

  // Settings apply without a reload.
  assert.equal(await dimmedOpacity(page), '0.55');
  await storeSettings({ dimInconclusive: false });
  await eventually(async () => (await dimmedOpacity(page)) === '1');
  await storeSettings({ dimInconclusive: true });
  await eventually(async () => (await dimmedOpacity(page)) === '0.55');
}

test('Firefox: the site switch turns the overlay on and off', async () => {
  const playground = await startPlayground();
  const { browser, close } = await launchFirefox();
  try {
    const page = await browser.newPage();
    await page.goto(playground.url);
    await page.waitForSelector('body[data-ready]');

    const switchedOn = await firefoxInPopup(
      browser,
      `doc.getElementById('site-switch').click();
      const line = await until(status);
      const [tab] = await pagePromise(page.chrome.tabs.query({ active: true, currentWindow: true }));
      const badge = await pagePromise(page.chrome.action.getBadgeText({ tabId: tab.id }));
      return { line, badge, checked: doc.getElementById('site-switch').getAttribute('aria-checked') };`
    );
    assert.deepEqual(switchedOn, { line: `${TOTAL} values found`, badge: String(TOTAL), checked: 'true' });

    const storeSettings = async (/** @type {Partial<Settings>} */ patch) => {
      await firefoxInPopup(browser, `await pagePromise(page.chrome.storage.sync.set(Cu.cloneInto(${JSON.stringify(patch)}, content)));`);
    };
    await checkLivePage(page, storeSettings);

    // After a reload the registered content scripts run by themselves.
    await page.reload();
    await eventually(async () => (await countMarks(page)) === TOTAL);

    // Switched off: every mark, the overlay and the badge go away at once.
    const switchedOff = await firefoxInPopup(
      browser,
      `doc.getElementById('site-switch').click();
      await until(() => doc.getElementById('site-switch').getAttribute('aria-checked') === 'false');
      await until(() => !doc.getElementById('scan-once').hidden);
      await wait(300);
      const [tab] = await pagePromise(page.chrome.tabs.query({ active: true, currentWindow: true }));
      return await pagePromise(page.chrome.action.getBadgeText({ tabId: tab.id }));`
    );
    assert.equal(switchedOff, '');
    await eventually(async () => (await countMarks(page)) === 0);
    assert.equal(await page.evaluate(() => document.querySelector('margin-of-error-overlay')), null);

    // And it stays off after a reload.
    await page.reload();
    await page.waitForSelector('body[data-ready]');
    await new Promise((resolve) => setTimeout(resolve, 800));
    assert.equal(await countMarks(page), 0);

    assert.deepEqual(await firefoxExtensionErrors(browser), []);
  } finally {
    await close();
    await playground.close();
  }
});

test('Chrome: a site that is on is scanned by itself and kept up to date', async () => {
  // Chrome's permission prompt can't be clicked headless, so this copy of the
  // extension starts with the permission for localhost, as if switched on.
  const playground = await startPlayground();
  const copy = extensionCopy();
  const { browser, close } = await launchChrome({ extensionDir: copy.dir });
  try {
    const worker = await (await browser.waitForTarget((target) => target.type() === 'service_worker')).worker();
    await eventually(async () => (await worker?.evaluate(() => chrome.scripting.getRegisteredContentScripts()))?.length === 1);
    const page = await browser.newPage();
    await page.goto(playground.url);
    await eventually(async () => (await countMarks(page)) === TOTAL);

    const popupState = await chromeWithPopup(browser, page, async (popup) => ({
      checked: await popup.$eval('#site-switch', (element) => element.getAttribute('aria-checked')),
      scanHidden: await popup.$eval('#scan-once', (element) => /** @type {HTMLElement} */ (element).hidden),
      line: await chromePopupStatus(popup),
      label: await popup.$eval('#site-label', (element) => element.textContent),
      badge: await popup.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ url: 'http://localhost/*' });
        return chrome.action.getBadgeText({ tabId: tab.id });
      }),
    }));
    assert.deepEqual(popupState, {
      checked: 'true',
      scanHidden: true,
      line: `${TOTAL} values found`,
      label: 'Active on localhost',
      badge: String(TOTAL),
    });

    const storeSettings = (/** @type {Partial<Settings>} */ patch) =>
      chromeWithPopup(browser, page, (popup) => popup.evaluate((patch) => chrome.storage.sync.set(patch), patch));
    await checkLivePage(page, storeSettings);

    const reported = await chromeExtensionErrors(browser);
    assert.deepEqual(reported.runtimeErrors, []);
  } finally {
    await close();
    copy.remove();
    await playground.close();
  }
});
