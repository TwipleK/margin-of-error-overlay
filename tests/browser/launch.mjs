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
import { Browser as BrowserName, computeExecutablePath } from '@puppeteer/browsers';
import puppeteer from 'puppeteer';
import serve from '../../scripts/serve.js';
import contentFiles from '../../shared/content-files.js';

const { CONTENT_FILES } = contentFiles;

export const EXTENSION_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const GECKO_ID = 'margin-of-error-overlay@twiplek.github.io';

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
 * @param {{ executablePath?: string, extensionDir?: string, lang?: string, keepWelcome?: boolean }} [options]  lang: the browser's own language.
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
    enableExtensions: [options.extensionDir ?? EXTENSION_DIR],
    executablePath: options.executablePath,
    userDataDir,
    // Chrome on Linux takes its language from the environment, not from --lang.
    env: { ...process.env, LANGUAGE: options.lang ?? 'en' },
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
    // Installing opens the welcome page. Left open, it could cover the page under test.
    const welcome = await browser.waitForTarget((target) => target.url().endsWith('/welcome/welcome.html'), { timeout: 10000 });
    if (!options.keepWelcome) await (await welcome.page())?.close();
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
 * @param {{ executablePath?: string, extensionDir?: string }} [options]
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
      // Grants optional permissions without the prompt, which a headless test can't click.
      'extensions.webextOptionalPermissionPrompts': false,
    },
  });
  const close = () => browser.close();

  try {
    const installed = /** @type {any} */ (await browser.installExtension(options.extensionDir ?? EXTENSION_DIR));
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

// ------------------------------------------------------------------ playground

/**
 * Serves the repository on a free port, like `npm run playground`.
 * @returns {Promise<{ url: string, close: () => Promise<void> }>}  url is the playground page.
 */
export async function startPlayground() {
  const server = await serve.startServer(0);
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    url: `http://localhost:${port}/tests/playground.html`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/**
 * Hovers the n-th element matching the selector, near its left edge, and waits
 * past the tooltip's show delay.
 * @param {import('puppeteer').Page} page
 * @param {string} selector
 * @param {number} [index]
 * @returns {Promise<{ x: number, y: number }>}  Where the pointer is, in viewport pixels.
 */
export async function hoverValue(page, selector, index = 0) {
  const point = await page.evaluate(
    (selector, index) => {
      const rect = document.querySelectorAll(selector)[index].getBoundingClientRect();
      return { x: rect.left + 10, y: rect.top + rect.height / 2 };
    },
    selector,
    index
  );
  await page.mouse.move(point.x - 40, point.y);
  await page.mouse.move(point.x, point.y, { steps: 3 });
  await new Promise((resolve) => setTimeout(resolve, 450));
  return point;
}

/** @typedef {import('puppeteer').Protocol.DOM.Node} DomNode */

/**
 * The overlay's element with everything inside, in Chrome. Its Shadow DOM is
 * closed, so only the DevTools protocol can read it.
 * @param {import('puppeteer').Page} page
 * @returns {Promise<DomNode | undefined>}
 */
async function overlayNode(page) {
  const session = await page.createCDPSession();
  try {
    const { root } = await session.send('DOM.getDocument', { depth: -1, pierce: true });
    /** @type {(node: DomNode) => DomNode | undefined} */
    const findHost = (node) => {
      if (node.localName === 'margin-of-error-overlay') return node;
      for (const child of node.children ?? []) {
        const host = findHost(child);
        if (host) return host;
      }
      return undefined;
    };
    return findHost(root);
  } finally {
    await session.detach();
  }
}

/** @param {DomNode} node @param {string} name */
function attributeOf(node, name) {
  const attributes = node.attributes ?? [];
  for (let i = 0; i < attributes.length; i += 2) if (attributes[i] === name) return attributes[i + 1];
  return undefined;
}

/**
 * The text the overlay shows right now: tooltip, peek badges or teach banner.
 * @param {import('puppeteer').Page} page
 * @returns {Promise<string>}  '' while nothing is showing.
 */
export async function overlayText(page) {
  /** @type {(node: DomNode) => string[]} */
  const texts = (node) => {
    if (node.localName === 'style' || attributeOf(node, 'hidden') !== undefined) return [];
    // A hidden tooltip keeps its text and is only transparent.
    const classes = attributeOf(node, 'class')?.split(' ') ?? [];
    if (classes.includes('tip') && !classes.includes('visible')) return [];
    if (node.nodeType === 3) return [node.nodeValue.trim()];
    return [...(node.children ?? []), ...(node.shadowRoots ?? [])].flatMap(texts);
  };
  const host = await overlayNode(page);
  return host ? texts(host).filter(Boolean).join(' ') : '';
}

/**
 * How far from the top of the window peek mode draws its first badge.
 * @param {import('puppeteer').Page} page
 * @returns {Promise<number>}  NaN if there is none.
 */
export async function badgeTop(page) {
  /** @type {(node: DomNode) => DomNode[]} */
  const all = (node) => [node, ...[...(node.children ?? []), ...(node.shadowRoots ?? [])].flatMap(all)];
  const host = await overlayNode(page);
  const badge = host && all(host).find((node) => attributeOf(node, 'class')?.split(' ').includes('badge'));
  return Number(badge && attributeOf(badge, 'style')?.match(/translate\([^,]+, (-?[\d.]+)px\)/)?.[1]);
}

// ------------------------------------------------------------------ the toolbar popup

/**
 * Clicks the toolbar button on the page and hands the opened popup to `use`.
 * @template T
 * @param {import('puppeteer').Browser} browser  A browser from launchChrome().
 * @param {import('puppeteer').Page} page  The tab the popup is for.
 * @param {(popup: import('puppeteer').Page) => Promise<T>} use
 * @returns {Promise<T>}
 */
export async function chromeWithPopup(browser, page, use) {
  const extension = [...(await browser.extensions()).values()].find((e) => e.name === 'Margin of Error Overlay');
  if (!extension) throw new Error('The extension is not installed');
  await page.bringToFront();
  await extension.triggerAction(page);

  /** @type {import('puppeteer').Page | undefined} */
  let popup;
  for (let tries = 0; !popup && tries < 50; tries++) {
    popup = (await extension.pages()).find((p) => p.url().endsWith('/popup/popup.html'));
    if (!popup) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!popup) throw new Error('The popup did not open');
  try {
    await popup.waitForSelector('#site-switch');
    return await use(popup);
  } finally {
    // The popup may have closed itself (teach mode does).
    if (!popup.isClosed()) await popup.close();
    await page.bringToFront();
  }
}

/**
 * Clicks the toolbar button on the page, then "Scan once" in the popup.
 * @param {import('puppeteer').Browser} browser  A browser from launchChrome().
 * @param {import('puppeteer').Page} page  The tab to scan.
 * @param {{ settings?: Partial<Settings> }} [options]  Stored before scanning.
 * @returns {Promise<string>}  The popup's status line.
 */
export function chromeScanOnce(browser, page, options = {}) {
  return chromeWithPopup(browser, page, async (popup) => {
    if (options.settings) {
      await popup.evaluate((settings) => chrome.storage.sync.set(settings), options.settings);
    }
    await popup.waitForSelector('#scan-once:not([hidden])');
    await popup.$eval('#status', (element) => (element.textContent = ''));
    await popup.click('#scan-once');
    return chromePopupStatus(popup);
  });
}

/**
 * Waits for the popup's status line and returns it.
 * @param {import('puppeteer').Page} popup
 * @returns {Promise<string>}
 */
export async function chromePopupStatus(popup) {
  await popup.waitForFunction(
    () => {
      const status = document.getElementById('status');
      return status && !status.hidden && status.textContent !== '';
    },
    { timeout: 10000 }
  );
  return popup.$eval('#status', (element) => element.textContent ?? '');
}

/**
 * Wraps the steps given to firefoxInPopup. Frame scripts see the popup through
 * Xray wrappers, so this works even though the popup's CSP forbids eval. Frame
 * scripts have no timers of their own; the popup window's are used.
 */
const FIREFOX_FRAME_SCRIPT = `
  const run = () => {
    const doc = content.document;
    const page = content.wrappedJSObject;
    const wait = (ms) => new Promise((resolve) => content.setTimeout(resolve, ms));
    const pagePromise = (promise) => new Promise((resolve, reject) =>
      promise.then(Cu.exportFunction((value) => resolve(value), content), Cu.exportFunction((error) => reject(String(error)), content)));
    const until = async (check, timeout = 10000) => {
      const started = Date.now();
      for (;;) {
        const value = check();
        if (value) return value;
        if (Date.now() - started > timeout) throw new Error('timed out waiting in the popup');
        await wait(50);
      }
    };
    const status = () => {
      const line = doc.getElementById('status');
      return !line.hidden && line.textContent ? line.textContent : null;
    };
    (async () => { BODY })().then(
      (value) => sendAsyncMessage('moe-test:result', { ok: true, value: value === undefined ? null : value }),
      (error) => sendAsyncMessage('moe-test:result', { ok: false, value: String(error) })
    );
  };
  if (content.document.readyState === 'complete') run();
  else content.addEventListener('load', run, { once: true });
`;

/**
 * Clicks the toolbar button in the current tab and runs `body` inside the popup.
 * `body` is the text of an async function body that can use doc, page (the
 * popup window), wait(ms), until(check), pagePromise(promise) and status().
 * @param {import('puppeteer').Browser} browser  A browser from launchFirefox().
 * @param {string} body
 * @returns {Promise<any>}  What body returned.
 */
export async function firefoxInPopup(browser, body) {
  const frameScript = FIREFOX_FRAME_SCRIPT.replace('BODY', body);
  const result = await firefoxPrivilegedEval(
    browser,
    `(async () => {
      const { ExtensionParent } = ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
      const extension = ExtensionParent.GlobalManager.getExtension(${JSON.stringify(GECKO_ID)});
      await ExtensionParent.apiManager.global.browserActionFor(extension).triggerAction(window);

      const started = Date.now();
      let popup = null;
      while (!popup) {
        if (Date.now() - started > 10000) throw new Error('The popup did not open');
        const candidate = [...document.querySelectorAll('browser[webextension-view-type="popup"]')].pop();
        if (candidate?.currentURI?.spec.endsWith('/popup/popup.html') && !candidate.webProgress?.isLoadingDocument) popup = candidate;
        else await new Promise((resolve) => setTimeout(resolve, 50));
      }

      const result = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('The popup steps did not finish')), 20000);
        popup.messageManager.addMessageListener('moe-test:result', function listener(message) {
          popup.messageManager.removeMessageListener('moe-test:result', listener);
          clearTimeout(timer);
          resolve(message.data);
        });
        popup.messageManager.loadFrameScript('data:,' + encodeURIComponent(${JSON.stringify(frameScript)}), false);
      });
      popup.closest('panel')?.hidePopup();
      return result;
    })()`
  );
  if (!result.ok) throw new Error(`In the popup: ${result.value}`);
  return result.value;
}

/**
 * Clicks the toolbar button in the current tab, then "Scan once" in the popup.
 * @param {import('puppeteer').Browser} browser  A browser from launchFirefox().
 * @param {{ settings?: Partial<Settings> }} [options]  Stored before scanning.
 * @returns {Promise<string>}  The popup's status line.
 */
export function firefoxScanOnce(browser, options = {}) {
  const storeSettings = options.settings
    ? `await pagePromise(page.chrome.storage.sync.set(Cu.cloneInto(${JSON.stringify(options.settings)}, content)));`
    : '';
  return firefoxInPopup(
    browser,
    `${storeSettings}
    await until(() => !doc.getElementById('scan-once').hidden);
    doc.getElementById('status').textContent = '';
    doc.getElementById('scan-once').click();
    return await until(status);`
  );
}

/**
 * The executable of a Firefox version downloaded with
 * `npx @puppeteer/browsers install firefox@stable_<version> --path ~/.cache/puppeteer`,
 * or null if it isn't there.
 * @param {string} version  e.g. "145.0"
 * @returns {string | null}
 */
export function cachedFirefox(version) {
  const cacheDir = process.env.PUPPETEER_CACHE_DIR ?? path.join(os.homedir(), '.cache', 'puppeteer');
  const executable = computeExecutablePath({ browser: BrowserName.FIREFOX, buildId: `stable_${version}`, cacheDir });
  return fs.existsSync(executable) ? executable : null;
}

/**
 * A copy of the extension that already has the host permission for
 * http://localhost, as if the user had switched the site on.
 * With `contentScripts`, the manifest also runs the content scripts there by
 * itself: for older Firefox, whose toolbar button the tests can't click
 * ('moz:scope', which firefoxPrivilegedEval needs, is ignored there).
 * Both browsers grant MV3 host permissions listed in the manifest at install.
 * @param {{ contentScripts?: boolean }} [options]
 * @returns {{ dir: string, remove: () => void }}
 */
export function extensionCopy(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moe-extension-'));
  for (const entry of ['manifest.json', 'background.js', 'content', 'shared', 'popup', 'options', 'welcome', '_locales', 'icons']) {
    fs.cpSync(path.join(EXTENSION_DIR, entry), path.join(dir, entry), { recursive: true });
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  manifest.host_permissions = ['http://localhost/*'];
  if (options.contentScripts) {
    manifest.content_scripts = [{ matches: ['http://localhost/*'], js: CONTENT_FILES, run_at: 'document_idle' }];
  }
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return { dir, remove: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

/**
 * Number of marked values on the page, per playground section.
 * @param {import('puppeteer').Page} page
 * @returns {Promise<Record<string, string[]>>}
 */
export function markedValues(page) {
  return page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('section[data-fixture]')].map((section) => [
        /** @type {HTMLElement} */ (section).dataset.fixture,
        [...section.querySelectorAll('[data-moe]')].map((element) => (element.textContent ?? '').replace(/\s+/g, ' ').trim()),
      ])
    )
  );
}

/**
 * Waits until `check` returns something truthy, polling every 100 ms.
 * @template T
 * @param {() => Promise<T>} check
 * @param {number} [timeout]
 * @returns {Promise<T>}
 */
export async function eventually(check, timeout = 10000) {
  const started = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - started > timeout) throw new Error('Timed out waiting for the page');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
