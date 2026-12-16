// @ts-check
/**
 * Starts headless Chrome or Firefox with the extension loaded, for the browser tests.
 *
 * Chrome is Chrome for Testing (downloaded by puppeteer), because branded Chrome
 * no longer accepts unpacked extensions from the command line. Firefox gets the
 * extension as a temporary add-on, like about:debugging does.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';

export const EXTENSION_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const GECKO_ID = 'margin-of-error-overlay@clemens.dev';

// Firefox gives every extension a random internal UUID per profile. Fixing it
// gives the extension pages a known moz-extension:// address.
export const FIREFOX_UUID = '6d0c6c38-3a0b-4c5e-9d64-1f2a7e0b5c11';

/**
 * @typedef {object} LaunchedBrowser
 * @property {import('puppeteer').Browser} browser
 * @property {string} extensionBaseUrl  e.g. "chrome-extension://abc…/" or "moz-extension://6d0c…/"
 * @property {() => Promise<void>} close  Closes the browser and deletes its temporary profile.
 */

/**
 * @param {{ executablePath?: string }} [options]
 * @returns {Promise<LaunchedBrowser>}
 */
export async function launchChrome(options = {}) {
  // Chrome records extension errors only in developer mode, so the profile starts with it on.
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moe-chrome-'));
  fs.mkdirSync(path.join(userDataDir, 'Default'));
  fs.writeFileSync(
    path.join(userDataDir, 'Default', 'Preferences'),
    JSON.stringify({ extensions: { ui: { developer_mode: true } } })
  );

  const browser = await puppeteer.launch({
    browser: 'chrome',
    headless: true,
    pipe: true,
    enableExtensions: [EXTENSION_DIR],
    executablePath: options.executablePath,
    userDataDir,
  });
  const close = async () => {
    await browser.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  };

  try {
    const worker = await browser.waitForTarget(
      (target) => target.type() === 'service_worker' && target.url().endsWith('/background.js'),
      { timeout: 10000 }
    );
    return { browser, extensionBaseUrl: worker.url().replace(/background\.js$/, ''), close };
  } catch (error) {
    await close();
    throw error;
  }
}

/**
 * The errors and warnings chrome://extensions shows for this extension.
 * @param {import('puppeteer').Browser} browser
 * @returns {Promise<{ manifestErrors: string[], runtimeErrors: string[], installWarnings: string[] }>}
 */
export async function chromeExtensionErrors(browser) {
  const page = await browser.newPage();
  try {
    await page.goto('chrome://extensions');
    return await page.evaluate(async () => {
      const g = /** @type {any} */ (globalThis);
      const all = await g.chrome.developerPrivate.getExtensionsInfo();
      const ours = all.find((/** @type {any} */ e) => e.name === 'Margin of Error Overlay');
      return {
        manifestErrors: ours.manifestErrors.map((/** @type {any} */ e) => e.message),
        runtimeErrors: ours.runtimeErrors.map((/** @type {any} */ e) => e.message),
        installWarnings: ours.installWarnings,
      };
    });
  } finally {
    await page.close();
  }
}

/**
 * @param {{ executablePath?: string }} [options]
 * @returns {Promise<LaunchedBrowser>}
 */
export async function launchFirefox(options = {}) {
  const browser = await puppeteer.launch({
    browser: 'firefox',
    headless: true,
    executablePath: options.executablePath,
    // Lets firefoxPrivilegedEval reach the browser window, see below.
    env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
    extraPrefsFirefox: {
      'extensions.webextensions.uuids': JSON.stringify({ [GECKO_ID]: FIREFOX_UUID }),
    },
  });
  const close = () => browser.close();

  try {
    const installed = /** @type {any} */ (await browser.installExtension(EXTENSION_DIR));
    const id = typeof installed === 'string' ? installed : installed.id;
    if (id !== GECKO_ID) throw new Error(`Firefox installed the extension as ${id}, expected ${GECKO_ID}`);
    return { browser, extensionBaseUrl: `moz-extension://${FIREFOX_UUID}/`, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/**
 * Runs JavaScript in Firefox's privileged browser window instead of a web page.
 * WebDriver BiDi refuses to open moz-extension:// pages and can't read the
 * browser console; this can. Returns the JSON-serialisable result.
 * @param {import('puppeteer').Browser} browser
 * @param {string} expression  May use await.
 * @returns {Promise<any>}
 */
export async function firefoxPrivilegedEval(browser, expression) {
  const connection = /** @type {any} */ (browser).connection;
  const tree = await connection.send('browsingContext.getTree', { 'moz:scope': 'chrome' });
  const context = tree.result.contexts[0].context;
  const response = await connection.send('script.evaluate', {
    expression: `(async () => JSON.stringify(await (async () => (${expression}))() ?? null))()`,
    target: { context },
    awaitPromise: true,
  });
  const result = response.result;
  if (result.type === 'exception') throw new Error(`Privileged eval failed: ${result.exceptionDetails.text}`);
  return JSON.parse(result.result.value);
}

/**
 * Opens an extension page in Firefox and waits until it has loaded.
 * @param {import('puppeteer').Browser} browser
 * @param {string} url  A moz-extension:// URL.
 * @returns {Promise<string>}  The page title.
 */
export async function firefoxOpenExtensionPage(browser, url) {
  return firefoxPrivilegedEval(
    browser,
    `new Promise((resolve) => {
      const tab = gBrowser.addTab(${JSON.stringify(url)}, {
        triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
      });
      gBrowser.selectedTab = tab;
      const started = Date.now();
      const poll = () => {
        const done = tab.linkedBrowser.contentTitle && !tab.hasAttribute('busy');
        if (done || Date.now() - started > 5000) resolve(tab.linkedBrowser.contentTitle);
        else setTimeout(poll, 50);
      };
      poll();
    })`
  );
}

/**
 * Errors in the Firefox browser console that mention the extension: script
 * errors in its pages and background, and manifest problems.
 * @param {import('puppeteer').Browser} browser
 * @returns {Promise<string[]>}
 */
export async function firefoxExtensionErrors(browser) {
  return firefoxPrivilegedEval(
    browser,
    `(Services.console.getMessageArray() || [])
      .map((m) => {
        try {
          m.QueryInterface(Ci.nsIScriptError);
          return { level: m.logLevel, text: m.errorMessage + ' @ ' + m.sourceName };
        } catch {
          return { level: m.logLevel, text: m.message };
        }
      })
      .filter((m) => m.level >= Ci.nsIConsoleMessage.warn)
      .map((m) => m.text)
      .filter((text) => text.includes(${JSON.stringify(FIREFOX_UUID)}) || text.includes(${JSON.stringify(GECKO_ID)}) || /Reading manifest/i.test(text))`
  );
}

/**
 * Opens a page and collects console errors and uncaught exceptions on it.
 * @param {import('puppeteer').Browser} browser
 * @param {string} url
 * @returns {Promise<{ page: import('puppeteer').Page, errors: string[] }>}
 */
export async function openPage(browser, url) {
  const page = await browser.newPage();
  /** @type {string[]} */
  const errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto(url, { waitUntil: 'load' });
  return { page, errors };
}
