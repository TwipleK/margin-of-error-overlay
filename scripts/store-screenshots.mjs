// @ts-check
/**
 * Makes the pictures for the store pages: 1280×800, English and German, in
 * docs/store/images/. They show the real extension on docs/store/demo.html, a
 * made-up stats page, so no other site's design or logo ends up in the store.
 *
 * Usage: npm run screenshots [-- en|de]
 */
import fs from 'node:fs';
import path from 'node:path';
import { EXTENSION_DIR, chromeWithPopup, eventually, extensionCopy, launchChrome, startPlayground } from '../tests/browser/launch.mjs';

const OUTPUT_DIR = path.join(EXTENSION_DIR, 'docs', 'store', 'images');
/** 800×500 CSS pixels at this scale are 1280×800; the stores shrink pictures, so text has to be large. */
const VIEWPORT = { width: 800, height: 500, deviceScaleFactor: 1.6 };

/** @param {number} ms */
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Puts a picture of the popup or options page on the demo page.
 * @param {import('puppeteer').Page} page
 * @param {string} id  "popup" or "options": the demo page has a style for each.
 * @param {Uint8Array} png
 */
async function showImage(page, id, png) {
  await page.evaluate(
    async (id, data) => {
      const image = Object.assign(new Image(), { id, src: `data:image/png;base64,${data}` });
      await image.decode();
      document.querySelector('main')?.append(image);
    },
    id,
    Buffer.from(png).toString('base64')
  );
}

/**
 * The popup as it looks for the demo page. Headless popups are cut off, so this
 * opens the popup's page in a tab and tells it which tab it belongs to.
 * @param {import('puppeteer').Browser} browser
 * @param {string} url
 * @returns {Promise<Uint8Array>}
 */
async function popupImage(browser, url) {
  const popup = await browser.newPage();
  await popup.setViewport({ width: 320, height: 420, deviceScaleFactor: 2 });
  await popup.evaluateOnNewDocument(() => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = /** @type {any} */ (() => query({ url: 'http://localhost/*' }));
  });
  await popup.goto(url);
  await popup.waitForFunction(() => document.getElementById('status')?.textContent);
  const height = await popup.evaluate(() => {
    const host = document.querySelector('#site-label b');
    if (host) host.textContent = 'stats.example'; // instead of localhost
    return document.body.offsetHeight;
  });
  const image = await popup.screenshot({ clip: { x: 0, y: 0, width: 320, height } });
  await popup.close();
  return image;
}

/** @param {'en' | 'de'} lang */
async function makeScreenshots(lang) {
  const folder = path.join(OUTPUT_DIR, lang);
  fs.mkdirSync(folder, { recursive: true });
  const server = await startPlayground();
  const copy = extensionCopy();
  const { browser, extensionBaseUrl, close } = await launchChrome({ extensionDir: copy.dir, lang });
  try {
    const worker = await (await browser.waitForTarget((target) => target.type() === 'service_worker')).worker();
    await eventually(async () => (await worker?.evaluate(() => chrome.scripting.getRegisteredContentScripts()))?.length === 1);
    const page = await browser.newPage();
    await page.setViewport(VIEWPORT);

    /** @param {string} scene */
    const open = (scene) => page.goto(server.url.replace('tests/playground.html', `docs/store/demo.html?lang=${lang}&scene=${scene}`));
    const marked = () => eventually(() => page.evaluate(() => document.querySelectorAll('[data-moe]').length === 8));
    /** @param {string} name */
    const save = (name) => page.screenshot({ path: /** @type {`${string}.png`} */ (path.join(folder, `${name}.png`)) });
    /** @param {Partial<Settings>} settings */
    const set = (settings) => worker?.evaluate((settings) => chrome.storage.sync.set(settings), settings);

    await set({ tooltipStyle: 'detailed' });
    await open('tooltip');
    await marked();
    const value = await page.$eval('tbody tr:nth-child(4) td:nth-child(2)', (cell) => {
      const { right, top, height } = cell.getBoundingClientRect();
      return { x: right - 25, y: top + height / 2 };
    });
    await page.mouse.move(value.x - 60, value.y);
    await page.mouse.move(value.x, value.y, { steps: 4 });
    await pause(600);
    await save('1-tooltip');

    await open('peek');
    await marked();
    await page.mouse.move(780, 20);
    await page.keyboard.down('Alt');
    await pause(400);
    await save('2-peek');
    await page.keyboard.up('Alt');

    await set({ tooltipStyle: 'simple' });
    await open('popup');
    await marked();
    const popupPicture = await popupImage(browser, `${extensionBaseUrl}popup/popup.html`);
    await page.bringToFront();
    await showImage(page, 'popup', popupPicture);
    await save('3-popup');

    // A larger window, so the panel at the bottom leaves its preview visible.
    await page.setViewport({ width: 1024, height: 640, deviceScaleFactor: 1.25 });
    await open('teach');
    await pause(600);
    await chromeWithPopup(browser, page, async (popup) => {
      await popup.waitForSelector('#teach:not([hidden])');
      await Promise.all([new Promise((resolve) => popup.once('close', resolve)), popup.click('#teach')]);
    });
    await page.click('tbody tr:nth-child(1) td:nth-child(2)');
    await pause(200);
    await page.click('tbody tr:nth-child(1) td:nth-child(3)');
    await pause(500);
    await save('4-teach');
    await page.setViewport(VIEWPORT);

    const options = await browser.newPage();
    await options.setViewport({ width: 720, height: 500, deviceScaleFactor: 2 });
    await options.goto(`${extensionBaseUrl}options/options.html`);
    await pause(400);
    const optionsPicture = await options.screenshot();
    await options.close();
    await page.bringToFront();
    await open('options');
    await showImage(page, 'options', optionsPicture);
    await save('5-options');

    // Chrome's small promo tile is the same in every language, so it has no words but the name.
    if (lang === 'en') {
      await page.setViewport({ width: 440, height: 280 });
      await open('promo');
      await page.screenshot({ path: path.join(OUTPUT_DIR, 'promo-440x280.png') });
    }
  } finally {
    await close();
    copy.remove();
    await server.close();
  }
}

/** @type {('en' | 'de')[]} */
const languages = process.argv[2] === 'en' || process.argv[2] === 'de' ? [process.argv[2]] : ['en', 'de'];
await Promise.all(languages.map(makeScreenshots));
