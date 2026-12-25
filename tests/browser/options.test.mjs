// @ts-check
/**
 * What the manual checklist used to cover, in Chrome: the welcome page, every
 * setting on the options page acting on an open page, German, peek mode's keys,
 * the badge on other pages, and rules surviving export, delete and import.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, startPlayground, chromeWithPopup, chromeExtensionErrors, extensionCopy, eventually, hoverValue, overlayText, badgeTop } from './launch.mjs';

const pause = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** @param {import('puppeteer').Page} page */
const countMarks = (page) => page.evaluate(() => document.querySelectorAll('[data-moe]').length);

/**
 * Moves the mouse away and back, then returns the tooltip's text.
 * @param {import('puppeteer').Page} page
 * @param {string} selector
 * @param {number} [index]
 */
async function tooltipOf(page, selector, index = 0) {
  await page.bringToFront();
  await page.mouse.move(2, 2);
  await eventually(async () => (await overlayText(page)) === '');
  await hoverValue(page, selector, index);
  await eventually(async () => (await overlayText(page)) !== '');
  return overlayText(page);
}

/**
 * Chrome with a copy of the extension that already has the permission for localhost.
 * @param {{ lang?: string, keepWelcome?: boolean }} [options]
 */
async function start(options) {
  const playground = await startPlayground();
  const copy = extensionCopy();
  const { browser, extensionBaseUrl, close } = await launchChrome({ extensionDir: copy.dir, ...options });
  const worker = await (await browser.waitForTarget((target) => target.type() === 'service_worker')).worker();
  await eventually(async () => (await worker?.evaluate(() => chrome.scripting.getRegisteredContentScripts()))?.length === 1);
  return {
    browser,
    extensionBaseUrl,
    playgroundUrl: playground.url,
    fixture: (/** @type {string} */ name) => playground.url.replace('playground.html', `fixtures/${name}`),
    stop: async () => {
      await close();
      copy.remove();
      await playground.close();
    },
  };
}

test('Chrome: settings on the options page act on an open page, and reset can be undone', async () => {
  const { browser, extensionBaseUrl, fixture, stop } = await start();
  try {
    const page = await browser.newPage();
    await page.goto(fixture('01-plain-table.html'));
    await eventually(async () => (await countMarks(page)) === 5);
    assert.match(await tooltipOf(page, '#plain [data-moe]'), /±3\.1%/);

    const options = await browser.newPage();
    await options.goto(`${extensionBaseUrl}options/options.html`);
    /** @param {string} selector @param {string} value */
    const type = async (selector, value) => {
      await options.bringToFront();
      await options.click(selector, { count: 3 });
      await options.keyboard.type(value);
      await options.keyboard.press('Tab');
    };
    /** @param {string} name @param {string} value */
    const choose = async (name, value) => {
      await options.bringToFront();
      await options.$eval(`input[name="${name}"][value="${value}"]`, (input) => /** @type {HTMLElement} */ (input).click());
    };
    const fields = () => options.evaluate(() => ['confidence', 'min-sample'].map((id) => /** @type {HTMLInputElement} */ (document.getElementById(id)).value));

    await type('#confidence', '80');
    assert.match(await tooltipOf(page, '#plain [data-moe]'), /±2\.0%/, 'narrower at 80%');
    await choose('decimals', '2');
    assert.match(await tooltipOf(page, '#plain [data-moe]'), /±2\.00%/, 'two decimals');

    // Zed has 24 games: a warning until the limit is lower.
    await chromeWithPopup(browser, page, (popup) => popup.evaluate(() => chrome.storage.sync.set({ tooltipStyle: 'detailed' })));
    const smallSample = /small sample|few games/i;
    const detailed = await tooltipOf(page, '#plain [data-moe]', 3);
    assert.match(detailed, smallSample);
    for (const part of ['58.3%', '24 games', '50%']) assert.ok(detailed.includes(part), `${part} in: ${detailed}`);
    await type('#min-sample', '20');
    assert.doesNotMatch(await tooltipOf(page, '#plain [data-moe]', 3), smallSample);

    // A number that can't be used is put back.
    await type('#confidence', '20');
    await eventually(async () => (await fields())[0] === '80');

    await choose('theme', 'dark');
    await eventually(() => options.evaluate(() => document.documentElement.dataset.theme === 'dark'));

    await options.bringToFront();
    await options.click('#reset');
    await eventually(async () => JSON.stringify(await fields()) === '["95","100"]');
    assert.match(await tooltipOf(page, '#plain [data-moe]'), /±3\.1%/, 'defaults again');
    await options.bringToFront();
    await options.click('#settings-message button');
    await eventually(async () => JSON.stringify(await fields()) === '["80","20"]');

    assert.deepEqual((await chromeExtensionErrors(browser)).runtimeErrors, []);
  } finally {
    await stop();
  }
});

test('Chrome: holding Alt shows badges, except while typing or with another key', async () => {
  const { browser, fixture, stop } = await start();
  try {
    const page = await browser.newPage();
    await page.goto(fixture('01-plain-table.html'));
    await eventually(async () => (await countMarks(page)) === 5);

    await page.keyboard.down('Alt');
    await eventually(async () => (await overlayText(page)) === '±3.1% ±1.4% ±1.0% ±18.4% ±0.8%');
    await page.keyboard.press('F9'); // any other key: this is a shortcut, not a peek
    assert.equal(await overlayText(page), '');
    await page.keyboard.up('Alt');

    await page.keyboard.down('Alt');
    await eventually(async () => (await overlayText(page)) !== '');
    await page.keyboard.up('Alt');
    assert.equal(await overlayText(page), '', 'letting go hides them');

    // Scrolling while holding Alt: each badge moves with its value.
    await page.evaluate(() => document.body.append(Object.assign(document.createElement('div'), { style: 'height: 3000px' })));
    await page.keyboard.down('Alt');
    await eventually(async () => (await overlayText(page)) !== '');
    const before = await badgeTop(page);
    await page.evaluate(() => scrollTo(0, 30));
    await pause(200);
    assert.equal(await badgeTop(page), before - 30);
    await page.keyboard.up('Alt');
    await page.evaluate(() => scrollTo(0, 0));

    await page.evaluate(() => {
      const field = document.createElement('input');
      document.body.append(field);
      field.focus();
    });
    await page.keyboard.down('Alt');
    await pause(200);
    assert.equal(await overlayText(page), '', 'Alt belongs to the text field');
    await page.keyboard.up('Alt');

    // The badge on the toolbar button belongs to the page, so it goes with it.
    const badge = () =>
      chromeWithPopup(browser, page, (popup) =>
        popup.evaluate(async () => {
          const [tab] = await chrome.tabs.query({ url: 'http://localhost/*' });
          return chrome.action.getBadgeText({ tabId: tab.id });
        })
      );
    assert.equal(await badge(), '5');
    await page.goto(fixture('08-noise.html'));
    await pause(800);
    assert.equal(await badge(), '');
  } finally {
    await stop();
  }
});

test('Chrome: a rule can be cancelled, edited, exported, deleted and imported again', async () => {
  const { browser, extensionBaseUrl, fixture, stop } = await start();
  const downloads = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'moe-download-'));
  try {
    const page = await browser.newPage();
    await page.goto(fixture('11-wpa.html'));
    await pause(500);
    /** @param {string} selector  A button in the popup that starts teach mode and closes the popup. */
    const startFromPopup = (selector) =>
      chromeWithPopup(browser, page, async (popup) => {
        await popup.waitForSelector(selector);
        await Promise.all([new Promise((resolve) => popup.once('close', resolve)), popup.click(selector)]);
      });

    await startFromPopup('#teach:not([hidden])');
    await eventually(async () => /Step 1 of 3/.test(await overlayText(page)));
    await page.keyboard.press('Escape');
    await eventually(async () => (await overlayText(page)) === '');

    await startFromPopup('#teach:not([hidden])');
    await page.click('#wpa tbody tr:nth-child(2) td:nth-child(2)');
    await page.click('#wpa tbody tr:nth-child(2) td:nth-child(3)');
    await eventually(async () => /Found 4 pairs/.test(await overlayText(page)));
    await page.keyboard.press('Enter');
    await eventually(async () => (await countMarks(page)) === 4);

    // Edit opens step 3 again with the name selected.
    await startFromPopup('#rule-list li button');
    await eventually(async () => /Found 4 pairs/.test(await overlayText(page)));
    await page.keyboard.type('Added win chance');
    await page.keyboard.press('Enter');

    const options = await browser.newPage();
    await options.goto(`${extensionBaseUrl}options/options.html`);
    const ruleNames = () => options.$$eval('#rule-rows td:nth-child(3)', (cells) => cells.map((cell) => cell.textContent));
    await eventually(async () => JSON.stringify(await ruleNames()) === '["Added win chance"]');

    const session = await browser.target().createCDPSession();
    await session.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    await options.click('#export');
    const file = path.join(downloads, 'margin-of-error-rules.json');
    await eventually(async () => fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('Added win chance'));

    await options.click('#rule-rows button');
    await eventually(async () => (await ruleNames()).length === 0);
    await eventually(async () => (await countMarks(page)) === 0);

    const [chooser] = await Promise.all([options.waitForFileChooser(), options.click('#import')]);
    await chooser.accept([file]);
    await eventually(async () => JSON.stringify(await ruleNames()) === '["Added win chance"]');
    await eventually(async () => (await countMarks(page)) === 4);
    assert.deepEqual((await chromeExtensionErrors(browser)).runtimeErrors, []);
  } finally {
    await stop();
    fs.rmSync(downloads, { recursive: true, force: true });
  }
});

test('Chrome in German: the welcome page opens after installing, and every page is translated', async () => {
  const { browser, extensionBaseUrl, fixture, stop } = await start({ lang: 'de', keepWelcome: true });
  try {
    const welcome = await (await browser.waitForTarget((target) => target.url().endsWith('/welcome/welcome.html'))).page();
    assert.ok(welcome);
    await eventually(async () => (await countMarks(welcome)) === 3);
    assert.equal(await welcome.evaluate(() => document.documentElement.lang), 'de');
    assert.match((await welcome.$eval('body', (body) => body.innerText)) ?? '', /Winrate/);

    const options = await browser.newPage();
    await options.goto(`${extensionBaseUrl}options/options.html`);
    assert.match(await options.$eval('body', (body) => body.innerText), /Zurücksetzen|zurücksetzen/);

    const page = await browser.newPage();
    await page.goto(fixture('05-german.html'));
    await eventually(async () => (await countMarks(page)) === 3);
    const popupText = await chromeWithPopup(browser, page, (popup) => popup.$eval('body', (body) => body.innerText));
    assert.match(popupText, /Aktiv auf localhost/);
    assert.match(popupText, /3 Werte gefunden/);
    assert.match(await tooltipOf(page, '[data-moe]'), /±\d,\d+\s%/, 'numbers as the page writes them');
  } finally {
    await stop();
  }
});

test('Chrome: pages that change without loading keep the right marks', async () => {
  const { browser, fixture, stop } = await start();
  try {
    const page = await browser.newPage();
    await page.goto(fixture('11-wpa.html'));
    await pause(500);
    await chromeWithPopup(browser, page, async (popup) => {
      await popup.waitForSelector('#teach:not([hidden])');
      await Promise.all([new Promise((resolve) => popup.once('close', resolve)), popup.click('#teach')]);
    });
    await page.click('#wpa tbody tr:nth-child(2) td:nth-child(2)');
    await page.click('#wpa tbody tr:nth-child(2) td:nth-child(3)');
    await eventually(async () => /Found 4 pairs/.test(await overlayText(page)));
    await page.keyboard.press('Enter');
    await eventually(async () => (await countMarks(page)) === 4);

    /** Changes the address and a bit of the page, as a site's own navigation does. @param {string} address */
    const navigate = (address) =>
      page.evaluate((address) => {
        history.pushState(null, '', address);
        document.body.append(document.createElement('p'));
      }, address);
    await navigate('/somewhere/else');
    await eventually(async () => (await countMarks(page)) === 0);
    await navigate('/tests/fixtures/11-wpa.html');
    await eventually(async () => (await countMarks(page)) === 4);

    // The site removes our layer: the next tooltip gets a new one.
    assert.notEqual(await tooltipOf(page, '#wpa [data-moe]'), '');
    await page.evaluate(() => document.querySelector('margin-of-error-overlay')?.remove());
    await page.mouse.move(2, 2);
    await pause(300);
    assert.notEqual(await tooltipOf(page, '#wpa [data-moe]'), '');

    // The site replaces its whole <body>, as Turbo does.
    await page.evaluate(async (address) => {
      const next = new DOMParser().parseFromString(await (await fetch(address)).text(), 'text/html');
      history.pushState(null, '', address);
      document.documentElement.replaceChild(document.adoptNode(next.body), document.body);
    }, fixture('01-plain-table.html'));
    await eventually(async () => (await countMarks(page)) === 5);
  } finally {
    await stop();
  }
});

test('Chrome: values under a transparent button have tooltips and can be taught, but not behind a banner', async () => {
  const { browser, fixture, stop } = await start();
  try {
    const page = await browser.newPage();
    await page.goto(fixture('20-covered-rows.html'));
    await eventually(async () => (await countMarks(page)) === 3);
    await page.evaluate(() => {
      for (const button of document.querySelectorAll('#covered button')) button.addEventListener('click', () => (document.title = button.textContent ?? ''));
    });
    assert.match(await tooltipOf(page, '#covered [data-moe]'), /±4\.8%/, 'text that ignores the mouse, under a button');
    assert.match(await tooltipOf(page, '#covered [data-moe]', 1), /±2\.0%/, 'text under a button');

    // The site's own button still gets the click.
    await page.click('#covered tbody tr:nth-child(2) button');
    assert.equal(await page.title(), 'Open Zed');

    await chromeWithPopup(browser, page, async (popup) => {
      await popup.waitForSelector('#teach:not([hidden])');
      await Promise.all([new Promise((resolve) => popup.once('close', resolve)), popup.click('#teach')]);
    });
    for (const column of [3, 4]) {
      const point = await page.$eval(`#covered tbody tr:nth-child(1) td:nth-child(${column})`, (cell) => {
        const rect = cell.getBoundingClientRect();
        return { x: rect.left + 8, y: rect.top + rect.height / 2 };
      });
      await page.mouse.click(point.x, point.y);
    }
    await eventually(async () => /Found 3 pairs/.test(await overlayText(page)));
    assert.equal(await page.title(), 'Open Zed', 'the button gets no click while teaching');
    await page.keyboard.press('Escape');

    // Behind something solid nobody sees the value, so there is no tooltip and no badge.
    await page.evaluate(() => document.body.append(Object.assign(document.createElement('div'), { id: 'banner', style: 'position: fixed; inset: 0; background: white' })));
    await page.mouse.move(2, 2);
    await pause(300);
    await hoverValue(page, '#covered [data-moe]');
    assert.equal(await overlayText(page), '');
    await page.keyboard.down('Alt');
    await pause(200);
    assert.equal(await overlayText(page), '');
    await page.keyboard.up('Alt');
  } finally {
    await stop();
  }
});
