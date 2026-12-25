// @ts-check
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { t, plural } = require('../../shared/i18n.js');

const ROOT = path.join(__dirname, '..', '..');
/** @param {string} lang @returns {Record<string, { message: string }>} */
const messages = (lang) => JSON.parse(fs.readFileSync(path.join(ROOT, '_locales', lang, 'messages.json'), 'utf8'));

/** All source files that may ask for a text. */
function sources() {
  const folders = ['content', 'content/detect', 'shared', 'popup', 'options', 'welcome'];
  const files = folders.flatMap((folder) => fs.readdirSync(path.join(ROOT, folder)).map((name) => path.join(ROOT, folder, name)));
  return [...files, path.join(ROOT, 'manifest.json'), path.join(ROOT, 'background.js')]
    .filter((file) => /\.(js|html|json)$/.test(file))
    .map((file) => fs.readFileSync(file, 'utf8'))
    .join('\n');
}

test('English and German have the same texts with the same placeholders', () => {
  const [en, de] = [messages('en'), messages('de')];
  assert.deepEqual(Object.keys(de), Object.keys(en));
  for (const [key, { message }] of Object.entries(en)) {
    assert.deepEqual(de[key].message.match(/\$\d/g) ?? [], message.match(/\$\d/g) ?? [], key);
    assert.ok(de[key].message.trim(), key);
  }
});

test('every text is used, and every text that is used exists', () => {
  const code = sources();
  const keys = Object.keys(messages('en'));
  for (const key of keys) {
    const base = key.replace(/(One|Many)$/, '');
    assert.ok(code.includes(`'${key}'`) || code.includes(`"${key}"`) || code.includes(`__MSG_${key}__`) || code.includes(`plural('${base}'`), `${key} is not used`);
  }
  const used = [...code.matchAll(/data-i18n(?:-label)?="(\w+)"|__MSG_(\w+)__|\bt\('(\w+)'/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  assert.ok(used.length > 50);
  for (const key of used) assert.ok(keys.includes(key), `${key} does not exist`);
});

test('the store limits: name 45 characters, description 132', () => {
  for (const lang of ['en', 'de']) {
    assert.ok(messages(lang).extName.message.length <= 45);
    assert.ok(messages(lang).extDescription.message.length <= 132);
  }
});

test('placeholders and plurals', () => {
  assert.equal(t('fromYourRules', 3), '3 from your rules');
  assert.equal(plural('valuesFound', 1), '1 value found');
  assert.equal(plural('valuesFound', 12), '12 values found');
});
