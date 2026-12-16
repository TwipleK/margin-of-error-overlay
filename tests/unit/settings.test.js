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
  const settings = migrateSettings({ confidence: 80, winRateReference: 150, tooltipStyle: 'fancy', honestyLine: true });
  assert.equal(settings.confidence, 95);
  assert.equal(settings.winRateReference, 50);
  assert.equal(settings.tooltipStyle, 'simple');
  assert.equal('honestyLine' in settings, false);
});
