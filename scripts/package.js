// @ts-check
/**
 * Builds the store uploads: dist/margin-of-error-overlay-<browser>-<version>.zip
 * for Chrome and for Firefox.
 *
 * The repository holds one manifest that both browsers load while developing.
 * Each store gets a copy without the keys only the other browser understands,
 * so neither store's review flags them. Zips are written with Node's zlib only
 * (no dependencies) and fixed timestamps, so the same sources give the same bytes.
 *
 * Usage: npm run package
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

/** What the extension needs at runtime; everything else (tests, docs, tooling) stays out. */
const INCLUDE = ['background.js', 'shared', 'content', 'popup', 'options', 'welcome', '_locales', 'icons', 'LICENSE'];
/** Files inside included folders that are sources for other files. */
const EXCLUDE = new Set(['icons/icon.svg']);

/** 1 January 2026, 00:00, in MS-DOS date/time format: zips need some date, and a fixed one keeps builds identical. */
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

// ------------------------------------------------------------------ manifests

/**
 * The manifest for the Chrome Web Store: Chrome warns about Firefox's keys.
 * @param {any} manifest
 * @returns {any}
 */
function chromeManifest(manifest) {
  const copy = structuredClone(manifest);
  delete copy.browser_specific_settings;
  delete copy.background.scripts;
  return copy;
}

/**
 * The manifest for addons.mozilla.org: Firefox warns about Chrome's keys.
 * @param {any} manifest
 * @returns {any}
 */
function firefoxManifest(manifest) {
  const copy = structuredClone(manifest);
  delete copy.background.service_worker;
  delete copy.minimum_chrome_version;
  return copy;
}

// ------------------------------------------------------------------ files

/**
 * Every file to ship, as paths relative to the repository with "/" separators, sorted.
 * @returns {string[]}
 */
function shippedFiles() {
  /** @type {string[]} */
  const files = [];
  /** @param {string} relative */
  const visit = (relative) => {
    const absolute = path.join(ROOT, relative);
    if (fs.statSync(absolute).isDirectory()) {
      for (const name of fs.readdirSync(absolute)) visit(path.posix.join(relative, name));
    } else if (!EXCLUDE.has(relative)) {
      files.push(relative);
    }
  };
  INCLUDE.forEach(visit);
  return files.sort();
}

// ------------------------------------------------------------------ zip

/**
 * A zip archive (deflate, no extras) of these entries.
 * @param {{ name: string, data: Buffer }[]} entries
 * @returns {Buffer}
 */
function zip(entries) {
  /** @type {Buffer[]} */
  const parts = [];
  /** @type {Buffer[]} */
  const central = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const crc = zlib.crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // local file header
    local.writeUInt16LE(20, 4); // version needed: 2.0
    local.writeUInt16LE(0x0800, 6); // names are UTF-8
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, nameBytes, compressed);

    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0); // central directory header
    header.writeUInt16LE(20, 4); // made by: 2.0
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0800, 8);
    header.writeUInt16LE(8, 10);
    header.writeUInt16LE(DOS_TIME, 12);
    header.writeUInt16LE(DOS_DATE, 14);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(compressed.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(nameBytes.length, 28);
    // extra, comment, disk, internal attributes: 0
    header.writeUInt32LE(0, 38); // external attributes
    header.writeUInt32LE(offset, 42);
    central.push(header, nameBytes);

    offset += local.length + nameBytes.length + compressed.length;
  }

  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); // end of central directory
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

// ------------------------------------------------------------------ build

/**
 * Writes both zips and returns their paths.
 * @returns {string[]}
 */
function buildAll() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const files = shippedFiles().map((name) => ({ name, data: fs.readFileSync(path.join(ROOT, name)) }));
  fs.mkdirSync(DIST, { recursive: true });

  /** @type {[string, (manifest: any) => any][]} */
  const targets = [
    ['chrome', chromeManifest],
    ['firefox', firefoxManifest],
  ];
  return targets.map(([browser, transform]) => {
    const manifestEntry = { name: 'manifest.json', data: Buffer.from(JSON.stringify(transform(manifest), null, 2) + '\n') };
    const file = path.join(DIST, `margin-of-error-overlay-${browser}-${manifest.version}.zip`);
    fs.writeFileSync(file, zip([manifestEntry, ...files]));
    return file;
  });
}

if (require.main === module) {
  for (const file of buildAll()) {
    console.log(`${path.relative(ROOT, file)}  ${(fs.statSync(file).size / 1024).toFixed(1)} KiB`);
  }
}

module.exports = { chromeManifest, firefoxManifest, shippedFiles, zip, buildAll };
