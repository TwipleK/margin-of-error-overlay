// @ts-check
/**
 * "Scan once" on the playground, through the real toolbar popup, in
 * Chrome, Firefox and Firefox 145 (which needs the underline fallback).
 * Screenshots of the tooltips land in tests/browser/output/ for a look by eye.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  EXTENSION_DIR,
  launchChrome,
  launchFirefox,
  chromeExtensionErrors,
  firefoxExtensionErrors,
  chromeScanOnce,
  firefoxScanOnce,
  startPlayground,
  hoverValue,
  cachedFirefox,
  extensionCopy,
} from './launch.mjs';

const OUTPUT_DIR = path.join(EXTENSION_DIR, 'tests', 'browser', 'output');
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

/** What each playground section must have marked, in page order. */
const EXPECTED = {
  '01-plain-table.html': ['51.8%', '54.6%', '46.1%', '58.3%', '50.2%'],
  '02-aria-grid.html': ['52.3%', '49.7%', '50.9%', '47.5%'],
  '03-pseudo-table-hashed.html': ['52.4%', '49.1%', '50.6%', '48.8%'],
  '04-deltas.html': ['52.1%', '+1.3%', '49.4%', '\u22120.6%', '53.0%', '+2.1%', '46.2%', '\u22123.4%'],
  '05-german.html': ['51,2 %', '53,8 %', '47,9 %'],
  '06-cards.html': ['51.2%', '53.4% WR (812 games)', 'Win rate 48.9%'],
  '07-pick-ban-win.html': ['49.2%', '50.4%', '51.1%'],
  '08-noise.html': [],
  '09-headerless.html': ['51.8%', '54.6%', '46.1%', '58.3%', '50.2%'],
  '10-resort.html': ['51.8%', '54.6%', '46.1%', '58.3%'],
  '11-wpa.html': [],
  '13-rank-column.html': [],
  '14-bare-numbers.html': ['52.70', '50', '47.99', '52.65', '54.30', '49.03'],
  '15-uneven-header.html': ['55.1%', '53.4%', '52.9%', '52.8%'],
  '16-records.html': ['.780', '.610', '.305', '52.29%', '47.04%', '50.49%', '61.9%'],
  '17-not-win-rates.html': [],
  '18-tiles.html': ['52.98%', '1.58%', '51.86%', '50.21%'],
  '19-wpa-cards.html': [],
  '20-covered-rows.html': ['53.1%', '48.7%', '51.0%'],
};
const EXPECTED_TOTAL = Object.values(EXPECTED).flat().length;

/**
 * What the extension did to the page, read from the page itself.
 * @param {import('puppeteer').Page} page
 */
function pageState(page) {
  return page.evaluate(() => ({
    marked: Object.fromEntries(
      [...document.querySelectorAll('section[data-fixture]')].map((section) => [
        /** @type {HTMLElement} */ (section).dataset.fixture,
        [...section.querySelectorAll('[data-moe]')].map((element) => (element.textContent ?? '').replace(/\s+/g, ' ').trim()),
      ])
    ),
    bodyElements: document.body.getElementsByTagName('*').length,
    rootChildren: [...document.documentElement.children].map((element) => element.localName),
    highlights: globalThis.CSS?.highlights?.get('moe-ok')?.size ?? 0,
    underline: getComputedStyle(/** @type {Element} */ (document.querySelector('#plain tbody td:nth-child(3)'))).textDecorationLine,
  }));
}

/**
 * The checks every browser must pass.
 * @param {{
 *   page: import('puppeteer').Page,
 *   scan: (options?: { settings?: Partial<Settings> }) => Promise<string>,
 *   name: string,
 *   highlightApi: boolean,
 * }} options
 */
async function checkScanOnce({ page, scan, name, highlightApi }) {
  const before = await pageState(page);

  assert.equal(await scan(), `${EXPECTED_TOTAL} values found`);
  const after = await pageState(page);
  assert.deepEqual(after.marked, EXPECTED, 'marked after the first scan');

  if (highlightApi) {
    assert.equal(after.highlights, EXPECTED_TOTAL, 'every value is in the highlight');
  } else {
    assert.equal(after.highlights, 0, 'no highlight where it cannot draw underlines');
    assert.equal(after.underline, 'underline', 'the attribute fallback underlines the cell');
  }

  // Hovering shows the default tooltip; screenshot it for a look by eye.
  await page.setViewport({ width: 760, height: 2700, deviceScaleFactor: 2 });
  const point = await hoverValue(page, '#plain [data-moe]', 1);
  await page.screenshot({
    path: path.join(OUTPUT_DIR, `${name}-simple.png`),
    captureBeyondViewport: false,
    clip: { x: 0, y: point.y - 120, width: 520, height: 170 },
  });

  // Peek mode: holding Alt shows a ± badge after every visible value.
  await page.mouse.move(700, 5);
  await page.keyboard.down('Alt');
  await new Promise((resolve) => setTimeout(resolve, 150));
  const deltas = await page.evaluate(() => /** @type {Element} */ (document.querySelector('#deltas')).getBoundingClientRect().top);
  await page.screenshot({
    path: path.join(OUTPUT_DIR, `${name}-peek.png`),
    captureBeyondViewport: false,
    clip: { x: 0, y: Math.max(0, deltas - 40), width: 620, height: 200 },
  });
  await page.keyboard.up('Alt');

  // The page's own tree is untouched: only the overlay host, on <html>, is new.
  const hovered = await pageState(page);
  assert.equal(hovered.bodyElements, before.bodyElements, 'no node was added inside <body>');
  assert.deepEqual(hovered.rootChildren, [...before.rootChildren, 'margin-of-error-overlay']);

  // Scanning again re-uses the running scripts instead of stacking a second copy.
  assert.equal(await scan({ settings: { tooltipStyle: 'detailed' } }), `${EXPECTED_TOTAL} values found`);
  const again = await pageState(page);
  assert.deepEqual(again.marked, EXPECTED, 'marked after scanning again');
  if (highlightApi) assert.equal(again.highlights, EXPECTED_TOTAL);
}

/**
 * Screenshots of the detailed tooltip on a dark and a light section.
 * Scanning again does not reload settings, so this reloads the page first.
 * @param {import('puppeteer').Page} page
 * @param {() => Promise<string>} scan
 * @param {string} name
 */
async function screenshotDetailed(page, scan, name) {
  await page.reload();
  await page.waitForSelector('body[data-ready]');
  await scan();
  for (const [selector, index, label] of /** @type {const} */ ([
    ['#plain [data-moe]', 1, 'dark'],
    ['#german [data-moe]', 0, 'light'],
    ['#deltas [data-moe]', 5, 'delta'],
  ])) {
    const point = await hoverValue(page, selector, index);
    await page.screenshot({
      path: path.join(OUTPUT_DIR, `${name}-detailed-${label}.png`),
      captureBeyondViewport: false,
      clip: { x: 0, y: point.y - 170, width: 520, height: 220 },
    });
  }
}

test('Chrome: "Scan once" marks the right values and shows the tooltip', async () => {
  const playground = await startPlayground();
  const { browser, close } = await launchChrome();
  try {
    const page = await browser.newPage();
    await page.goto(playground.url);
    await page.waitForSelector('body[data-ready]');
    const scan = (/** @type {{ settings?: Partial<Settings> }} */ options = {}) => chromeScanOnce(browser, page, options);

    await checkScanOnce({ page, scan, name: 'chrome', highlightApi: true });
    await screenshotDetailed(page, scan, 'chrome');

    const reported = await chromeExtensionErrors(browser);
    assert.deepEqual(reported.runtimeErrors, []);
  } finally {
    await close();
    await playground.close();
  }
});

test('Firefox: "Scan once" marks the right values and shows the tooltip', async () => {
  const playground = await startPlayground();
  const { browser, close } = await launchFirefox();
  try {
    const page = await browser.newPage();
    await page.goto(playground.url);
    await page.waitForSelector('body[data-ready]');
    const scan = (/** @type {{ settings?: Partial<Settings> }} */ options = {}) => firefoxScanOnce(browser, options);

    await checkScanOnce({ page, scan, name: 'firefox', highlightApi: true });
    await screenshotDetailed(page, scan, 'firefox');

    assert.deepEqual(await firefoxExtensionErrors(browser), []);
  } finally {
    await close();
    await playground.close();
  }
});

const firefox145 = cachedFirefox('145.0');

test(
  'Firefox 145: values are underlined through the attribute fallback',
  { skip: firefox145 ? false : 'Firefox 145 is not downloaded: npx @puppeteer/browsers install firefox@stable_145.0 --path ~/.cache/puppeteer' },
  async () => {
    // Firefox 145 has the Highlight API but draws no underlines with it.
    const playground = await startPlayground();
    const copy = extensionCopy({ contentScripts: true });
    const { browser, close } = await launchFirefox({ executablePath: /** @type {string} */ (firefox145), extensionDir: copy.dir });
    try {
      assert.match(await browser.version(), /^firefox\/145\./);
      const page = await browser.newPage();
      /** @type {string[]} */
      const errors = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
      await page.setViewport({ width: 760, height: 900, deviceScaleFactor: 2 });
      await page.goto(playground.url.replace('playground.html', 'fixtures/01-plain-table.html'));
      await page.waitForSelector('[data-moe]', { timeout: 10000 });

      const state = await page.evaluate(() => ({
        marked: [...document.querySelectorAll('[data-moe]')].map((element) => element.textContent),
        highlights: CSS.highlights.get('moe-ok')?.size ?? 0,
        underline: getComputedStyle(/** @type {Element} */ (document.querySelector('[data-moe]'))).textDecorationLine,
      }));
      assert.deepEqual(state.marked, EXPECTED['01-plain-table.html']);
      assert.equal(state.highlights, 0);
      assert.equal(state.underline, 'underline');

      const point = await hoverValue(page, '[data-moe]', 1);
      await page.screenshot({
        path: path.join(OUTPUT_DIR, 'firefox-145-simple.png'),
        captureBeyondViewport: false,
        clip: { x: 0, y: point.y - 120, width: 520, height: 170 },
      });
      const rootChildren = await page.evaluate(() => [...document.documentElement.children].map((element) => element.localName));
      assert.deepEqual(rootChildren, ['head', 'body', 'margin-of-error-overlay']);
      assert.deepEqual(errors, []);
    } finally {
      await close();
      copy.remove();
      await playground.close();
    }
  }
);
