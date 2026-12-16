// @ts-check
/** The store packages: each browser's manifest and the files that ship. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { chromeManifest, firefoxManifest, shippedFiles, zip } = require('../../scripts/package.js');

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'manifest.json'), 'utf8'));

test("each store's manifest drops the other browser's keys and keeps the rest", () => {
  const chrome = chromeManifest(manifest);
  assert.equal(chrome.browser_specific_settings, undefined);
  assert.deepEqual(chrome.background, { service_worker: 'background.js' });
  assert.equal(chrome.minimum_chrome_version, manifest.minimum_chrome_version);

  const firefox = firefoxManifest(manifest);
  assert.equal(firefox.minimum_chrome_version, undefined);
  assert.deepEqual(firefox.background, { scripts: manifest.background.scripts });
  assert.deepEqual(firefox.browser_specific_settings, manifest.browser_specific_settings);

  assert.ok(manifest.background.service_worker && manifest.background.scripts, 'the original is untouched');
});

test('only runtime files ship, and every file the manifest names is among them', () => {
  const files = shippedFiles();
  assert.ok(!files.some((file) => /^(tests|docs|scripts|types|node_modules)\//.test(file)));
  assert.ok(!files.includes('icons/icon.svg'));
  const named = [
    manifest.background.service_worker,
    ...manifest.background.scripts,
    manifest.action.default_popup,
    manifest.options_ui.page,
    ...Object.values(manifest.icons),
    ...require('../../shared/content-files.js').CONTENT_FILES,
  ];
  for (const file of named) assert.ok(files.includes(file), `${file} ships`);
});

test('the zip writer produces entries zlib can read back', () => {
  const data = Buffer.from('hello, hello, hello');
  const archive = zip([{ name: 'a.txt', data }]);
  assert.equal(archive.readUInt32LE(0), 0x04034b50);
  const compressedSize = archive.readUInt32LE(18);
  const nameLength = archive.readUInt16LE(26);
  const body = archive.subarray(30 + nameLength, 30 + nameLength + compressedSize);
  assert.deepEqual(zlib.inflateRawSync(body), data);
  assert.equal(archive.readUInt32LE(archive.length - 22), 0x06054b50);
});
