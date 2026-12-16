// @ts-check
/**
 * Big pages and extension reloads, in Chrome with the site switched on:
 * - a 2,000-row table is marked without a long freeze, and a change to one row
 *   is picked up by a partial re-scan;
 * - after the extension reloads, the old scripts remove their marks and the new
 *   ones take over, so nothing is doubled.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { launchChrome, startPlayground, extensionCopy, eventually } from './launch.mjs';

const ROWS = 2000;

/** @param {import('puppeteer').Page} page */
const countMarks = (page) => page.evaluate(() => document.querySelectorAll('[data-moe]').length);

test('Chrome: a 2,000-row table is marked quickly and one changed row is re-scanned', async () => {
  const playground = await startPlayground();
  const copy = extensionCopy();
  const { browser, close } = await launchChrome({ extensionDir: copy.dir });
  try {
    const worker = await (await browser.waitForTarget((target) => target.type() === 'service_worker')).worker();
    await eventually(async () => (await worker?.evaluate(() => chrome.scripting.getRegisteredContentScripts()))?.length === 1);
    const page = await browser.newPage();
    // Long tasks are recorded from the start, before the content scripts run.
    await page.evaluateOnNewDocument(() => {
      /** @type {any} */ (window).longTasks = [];
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) /** @type {any} */ (window).longTasks.push(Math.round(entry.duration));
      }).observe({ type: 'longtask', buffered: true });
    });
    const started = Date.now();
    await page.goto(playground.url.replace('playground.html', `fixtures/perf-2000.html?rows=${ROWS}`));
    await eventually(async () => (await countMarks(page)) === ROWS, 20000);
    const elapsed = Date.now() - started;

    // One row changes its win rate and games, like a live update, so that its verdict flips.
    const cellSelector = '#big tbody tr:nth-child(1000) td:nth-child(3)';
    const before = await page.$eval(cellSelector, (cell) => cell.getAttribute('data-moe-verdict'));
    const after = before === 'above' ? 'below' : 'above';
    await page.evaluate((after) => {
      const row = /** @type {HTMLTableRowElement} */ (document.querySelector('#big tbody tr:nth-child(1000)'));
      row.cells[2].textContent = after === 'above' ? '90.0%' : '10.0%';
      row.cells[4].textContent = '5,000';
    }, after);
    await eventually(async () => (await page.$eval(cellSelector, (cell) => cell.getAttribute('data-moe-verdict'))) === after);
    assert.equal(await countMarks(page), ROWS);

    const longTasks = await page.evaluate(() => /** @type {any} */ (window).longTasks);
    const longest = Math.max(0, ...longTasks);
    console.log(`${ROWS} rows marked ${elapsed} ms after navigation; longest task ${longest} ms`);
    // Generous for slow CI machines; on a desktop the first scan is about 100 ms.
    assert.ok(longest < 1500, `longest task ${longest} ms`);
  } finally {
    await close();
    copy.remove();
    await playground.close();
  }
});

test('Chrome: after the extension reloads, old marks are removed and new ones take over', async () => {
  const playground = await startPlayground();
  const copy = extensionCopy();
  const { browser, close } = await launchChrome({ extensionDir: copy.dir });
  try {
    const target = await browser.waitForTarget((t) => t.type() === 'service_worker');
    const worker = await target.worker();
    await eventually(async () => (await worker?.evaluate(() => chrome.scripting.getRegisteredContentScripts()))?.length === 1);
    const page = await browser.newPage();
    await page.goto(playground.url.replace('playground.html', 'fixtures/01-plain-table.html'));
    await eventually(async () => (await countMarks(page)) === 5);
    /** What both copies would leave behind: the page sees the same highlight registry and adopted sheets. */
    const leftovers = () =>
      page.evaluate(() => ({
        ranges: CSS.highlights.get('moe-ok')?.size ?? 0,
        sheets: document.adoptedStyleSheets.length,
        marks: document.querySelectorAll('[data-moe]').length,
      }));
    assert.deepEqual(await leftovers(), { ranges: 5, sheets: 1, marks: 5 });
    await page.evaluate(() => document.addEventListener('margin-of-error-overlay:replaced', () => ((/** @type {any} */ (window)).replaced = true)));

    await worker?.evaluate(() => chrome.runtime.reload()).catch(() => {});
    // The new copy injects itself into open tabs of switched-on sites (onInstalled) and announces itself.
    await eventually(() => page.evaluate(() => (/** @type {any} */ (window)).replaced === true), 15000);
    await new Promise((resolve) => setTimeout(resolve, 500));
    // Without the clean-up there would be 10 ranges and 2 sheets.
    assert.deepEqual(await leftovers(), { ranges: 5, sheets: 1, marks: 5 });
  } finally {
    await close();
    copy.remove();
    await playground.close();
  }
});
