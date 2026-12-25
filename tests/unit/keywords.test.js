// @ts-check
const test = require('node:test');
const assert = require('node:assert/strict');
const keywords = require('../../shared/keywords.js');

test('win rate headers', () => {
  for (const header of ['Win Rate', 'WINRATE', 'Win%', 'Win %', 'WR', 'Siegrate', 'Gewinnrate', 'Siegquote', 'Victory rate', 'Win Rate ▲', 'Win Rate (%)']) {
    assert.ok(keywords.classifyLabel(header).winRate > 0, header);
  }
  assert.equal(keywords.classifyLabel('Wins').winRate, 0);
  assert.equal(keywords.classifyLabel('Twin').winRate, 0);
  assert.ok(keywords.classifyLabel('Win').winRate < keywords.classifyLabel('Win Rate').winRate, 'a bare "win" is weaker');
});

test('sample size headers', () => {
  for (const header of ['Games', 'Matches', 'Spiele', 'Partien', 'Picks', 'Sample', 'Sample size', 'n', '#', 'Played', 'Count', 'Anzahl', 'Total Games']) {
    assert.ok(keywords.classifyLabel(header).sample > 0, header);
  }
  assert.ok(keywords.classifyLabel('#').sample < keywords.classifyLabel('Games').sample, '"#" is weaker than "Games"');
  assert.equal(keywords.classifyLabel('Champion').sample, 0);
  assert.equal(keywords.classifyLabel('#1').sample, 0);
});

test('excluded percentage columns', () => {
  for (const header of ['Pick Rate', 'Pickrate', 'Pick %', 'Ban', 'Ban Rate', 'Play rate', 'Popularity', 'Presence', 'KDA', 'CS', 'Gold', 'Dmg', 'Tier', 'Rank']) {
    assert.ok(keywords.classifyLabel(header).excluded, header);
  }
  assert.equal(keywords.classifyLabel('Picks').excluded, false, 'a bare "Picks" count column is a sample size');
  assert.equal(keywords.classifyLabel('Win Rate').excluded, false);
});

test('noise words', () => {
  for (const text of ['30% off', 'Sale', 'Rabatt 20%', 'Battery 80%', 'Akku', 'Progress', 'CPU 45%', 'RAM', 'Humidity', 'Chance of rain 40%']) {
    assert.ok(keywords.containsNoise(text), text);
  }
  assert.equal(keywords.containsNoise('Win Rate 51%'), false);
  assert.equal(keywords.containsNoise('Coffee'), false, '"off" must be a whole word');
});

test('generated class names are unstable', () => {
  for (const name of ['css-1x9z2k', 'sc-bdVaJa', 'kJhGfD', '_3xYz9a', 'jsx-123456', 'Table_row__3xYz9', 'a1b2c3', 'row-3xk92b']) {
    assert.ok(keywords.isUnstableClassName(name), name);
  }
  for (const name of ['row', 'table-row', 'champion-name', 'winRate', 'col-12', 'p-4', 'w-1/2', 'is-active', 'text-right', 'h2']) {
    assert.equal(keywords.isUnstableClassName(name), false, name);
  }
  assert.deepEqual(keywords.stableClassNames(['row', 'css-1x9z2k', 'odd']), ['odd', 'row']);
});

test('change detection for teach mode defaults', () => {
  for (const label of ['WPA', 'wpa', 'WR Delta', 'Δ Win Rate', 'Win probability added', 'Win Rate Added', 'Impact on win rate']) assert.ok(keywords.looksLikeChange(label), label);
  for (const label of ['Win Rate', 'Pick Rate', '']) assert.ok(!keywords.looksLikeChange(label), label);
});

test('win rate detection for teach mode defaults', () => {
  assert.equal(keywords.looksLikeWinRate('Win Rate'), true);
  assert.equal(keywords.looksLikeWinRate('WPA'), false);
  assert.equal(keywords.looksLikeWinRate('Win Rate Added'), false);
  assert.equal(keywords.looksLikeWinRate('First Blood %'), false);
});

test('stats of a model are excluded, changes and wins or losses are told apart', () => {
  for (const header of ['WPA', 'Win Probability Added', 'Win probability', 'Win Shares', 'Siegwahrscheinlichkeit']) {
    assert.ok(keywords.classifyLabel(header).excluded, header);
    assert.equal(keywords.looksLikeWinRate(header), false, header);
  }
  assert.ok(keywords.classifyLabel('WR Delta').change);
  assert.ok(keywords.classifyLabel('Δ Win Rate').change);
  assert.equal(keywords.classifyLabel('Win Rate').change, false);
  assert.ok(keywords.classifyLabel('W').wins && keywords.classifyLabel('L').losses);
  assert.equal(keywords.classifyLabel('Games behind').sample, 0);
  assert.equal(keywords.classifyHeader('#', 'Rank').sample, 0);
  assert.ok(keywords.classifyHeader('#', '').sample > 0);
  assert.ok(keywords.classifyHeader('', 'Win rate').winRate > 0, 'icon-only header');
  assert.equal(keywords.classifyHeader('Win rate', 'Share of games won in this rank').excluded, false, 'an explanation does not change the header');
});
