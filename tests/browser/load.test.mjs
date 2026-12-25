// @ts-check
/**
 * The extension loads in Chrome and Firefox without errors.
 * Run: npm run test:browser
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  launchChrome,
  launchFirefox,
  openPage,
  chromeExtensionErrors,
  firefoxOpenExtensionPage,
  firefoxExtensionErrors,
} from './launch.mjs';

const EXTENSION_PAGES = [
  { path: 'popup/popup.html', title: 'Margin of Error Overlay' },
  { path: 'options/options.html', title: 'Margin of Error Overlay options' },
  { path: 'welcome/welcome.html', title: 'Margin of Error Overlay' },
];

// The shared manifest lists background.scripts for Firefox. Chrome ignores the key
// but notes it on chrome://extensions; the Chrome store zip leaves it out.
const KNOWN_CHROME_MANIFEST_NOTES = ["'background.scripts' requires manifest version of 2 or lower."];

test('Chrome: service worker starts and the extension pages load without errors', async () => {
  const { browser, extensionBaseUrl, close } = await launchChrome();
  try {
    for (const { path, title } of EXTENSION_PAGES) {
      const { page, errors } = await openPage(browser, extensionBaseUrl + path);
      assert.equal(await page.title(), title);
      assert.deepEqual(errors, [], `${path} logged errors`);
    }

    const reported = await chromeExtensionErrors(browser);
    assert.deepEqual(reported.runtimeErrors, []);
    assert.deepEqual(reported.installWarnings, []);
    assert.deepEqual(reported.manifestErrors, KNOWN_CHROME_MANIFEST_NOTES);
  } finally {
    await close();
  }
});

test('Firefox: installs as a temporary add-on and the extension pages load without errors', async () => {
  const { browser, extensionBaseUrl, close } = await launchFirefox();
  try {
    for (const { path, title } of EXTENSION_PAGES) {
      assert.equal(await firefoxOpenExtensionPage(browser, extensionBaseUrl + path), title);
    }
    assert.deepEqual(await firefoxExtensionErrors(browser), []);
  } finally {
    await close();
  }
});
