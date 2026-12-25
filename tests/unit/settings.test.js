// @ts-check
const test = require('node:test');
const assert = require('node:assert/strict');
const { migrateSettings, DEFAULT_SETTINGS } = require('../../shared/settings.js');

test('empty storage gives the defaults', () => {
  assert.deepEqual(migrateSettings({}), DEFAULT_SETTINGS);
  assert.equal(DEFAULT_SETTINGS.tooltipStyle, 'simple');
  assert.equal(DEFAULT_SETTINGS.confidence, 95);
});

test('valid values are kept', () => {
  const settings = migrateSettings({ confidence: 99, winRateReference: 52, tooltipStyle: 'detailed', peekKey: 'Shift', dimInconclusive: false });
  assert.equal(settings.confidence, 99);
  assert.equal(settings.winRateReference, 52);
  assert.equal(settings.tooltipStyle, 'detailed');
  assert.equal(settings.peekKey, 'Shift');
  assert.equal(settings.dimInconclusive, false);
});

test('invalid or unknown values fall back to defaults and are dropped', () => {
  const settings = migrateSettings({ confidence: 100, winRateReference: 150, tooltipStyle: 'fancy', theme: 'pink', decimals: 7, minSample: -5, honestyLine: true });
  assert.equal(settings.confidence, 95);
  assert.equal(settings.winRateReference, 50);
  assert.equal(settings.tooltipStyle, 'simple');
  assert.equal(settings.theme, 'auto');
  assert.equal(settings.decimals, 'auto');
  assert.equal(settings.minSample, 100);
  assert.equal('honestyLine' in settings, false);
});

test('own confidence level, theme, decimals and sample limit are kept', () => {
  const settings = migrateSettings({ confidence: 97.5, theme: 'dark', decimals: 0, minSample: 0 });
  assert.equal(settings.confidence, 97.5);
  assert.equal(settings.theme, 'dark');
  assert.equal(settings.decimals, 0);
  assert.equal(settings.minSample, 0);
  assert.equal(migrateSettings({ confidence: 95.44 }).confidence, 95.4, 'one decimal is enough');
});
