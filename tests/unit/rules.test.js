// @ts-check
/** Taught rules: storage format, page matching, export and import. */
const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../../shared/rules.js');

/** @returns {Rule} */
function sample(overrides = {}) {
  return {
    id: 'rule-1',
    hostname: 'example.gg',
    pathPattern: '/champions/*/build',
    rowSelector: 'table#stats > tbody > tr',
    valuePath: ':scope > td:nth-of-type(2)',
    nPath: ':scope > td:nth-of-type(3)',
    metric: { name: 'WPA', valueType: 'change', reference: 0, scale: 'percent' },
    createdAt: 1,
    version: 1,
    ...overrides,
  };
}

test('the default path pattern replaces ids, keeps words', () => {
  assert.equal(rules.pathPatternFor('/match/123456/overview'), '/match/*/overview');
  assert.equal(rules.pathPatternFor('/champions/ahri/build'), '/champions/ahri/build');
  assert.equal(rules.pathPatternFor('/u/a1b2c3d4e5f6/stats'), '/u/*/stats');
  assert.equal(rules.pathPatternFor('/patch/14.10'), '/patch/14.10');
  assert.equal(rules.pathPatternFor('/'), '/');
});

test('path patterns: "*" is one segment, trailing slashes do not matter', () => {
  assert.ok(rules.pathMatches('/champions/*/build', '/champions/ahri/build'));
  assert.ok(rules.pathMatches('/champions/*/build', '/champions/ahri/build/'));
  assert.ok(!rules.pathMatches('/champions/*/build', '/champions/ahri/runes'));
  assert.ok(!rules.pathMatches('/champions/*/build', '/champions/a/b/build'));
  assert.ok(rules.pathMatches('*', '/anything/at/all'));
  assert.ok(rules.pathMatches('/a.b', '/a.b') && !rules.pathMatches('/a.b', '/axb'));
});

test('rules apply only to their own site and pages', () => {
  const list = [sample(), sample({ id: 'rule-2', pathPattern: '*' }), sample({ id: 'rule-3', hostname: 'other.gg', pathPattern: '*' })];
  const ids = (/** @type {string} */ pathname) => rules.rulesForLocation(list, { hostname: 'example.gg', pathname }).map((r) => r.id);
  assert.deepEqual(ids('/champions/zed/build'), ['rule-1', 'rule-2']);
  assert.deepEqual(ids('/tier-list'), ['rule-2']);
});

test('invalid rules are dropped when loading', () => {
  const stored = {
    schemaVersion: 1,
    rules: [
      sample(),
      sample({ id: 'no-scope', valuePath: 'td:nth-of-type(2)' }),
      sample({ id: 'rate-ref', metric: { name: 'X', valueType: 'rate', reference: 2, scale: 'percent' } }),
      sample({ id: 'no-name', metric: { name: '  ', valueType: 'rate', reference: null, scale: 'percent' } }),
      { id: 'junk' },
      null,
    ],
  };
  assert.deepEqual(rules.migrateRules(stored).map((r) => r.id), ['rule-1']);
  assert.deepEqual(rules.migrateRules(undefined), []);
});

test('export and import round-trip; import replaces rules with the same id', () => {
  const json = rules.exportRules([sample()]);
  const { rules: imported, dropped } = rules.parseImport(json);
  assert.equal(dropped, 0);
  assert.deepEqual(imported, [sample()]);

  const changed = sample({ metric: { name: 'WPA (new)', valueType: 'change', reference: 0, scale: 'percent' } });
  const merged = rules.mergeRules([sample(), sample({ id: 'rule-2' })], [changed, sample({ id: 'rule-3' })]);
  assert.deepEqual(merged.map((r) => [r.id, r.metric.name]), [['rule-1', 'WPA (new)'], ['rule-2', 'WPA'], ['rule-3', 'WPA']]);

  assert.throws(() => rules.parseImport('not json'), /valid JSON/);
  assert.throws(() => rules.parseImport('{"x":1}'), /contain rules/);
  assert.equal(rules.parseImport(JSON.stringify([sample(), { id: 'bad' }])).dropped, 1);
});

test('describing a comparison', () => {
  assert.equal(rules.describeReference({ name: 'WR', valueType: 'rate', reference: 0.5, scale: 'percent' }), 'compared with 50%');
  assert.equal(rules.describeReference({ name: 'WPA', valueType: 'change', reference: 0, scale: 'percent' }), 'compared with 0');
  assert.equal(rules.describeReference({ name: 'Δ', valueType: 'change', reference: null, scale: 'fraction' }), 'no comparison');
});
