// @ts-check
/**
 * Detection against the HTML fixtures, in jsdom.
 * The content scripts are evaluated inside the jsdom window, as the browser would.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { DEFAULT_SETTINGS } = require('../../shared/settings.js');

const ROOT = path.join(__dirname, '..', '..');
const DETECTION_FILES = [
  'content/namespace.js',
  'shared/keywords.js',
  'content/parse.js',
  'content/stats.js',
  'content/format.js',
  'content/detect/text.js',
  'content/detect/noise.js',
  'content/detect/taught.js',
  'content/detect/tables.js',
  'content/detect/proximity.js',
  'content/detect/index.js',
  'content/teach.js',
];
const sources = DETECTION_FILES.map((file) => fs.readFileSync(path.join(ROOT, file), 'utf8'));

/**
 * Copies values out of the jsdom realm: its arrays and objects have different
 * prototypes, which strict deep-equal would treat as a difference.
 * @template T
 * @param {T} value
 * @returns {T}
 */
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * The fixture in jsdom with the detection scripts loaded.
 * @param {string} fixture  File name in tests/fixtures.
 */
function load(fixture) {
  const html = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', fixture), 'utf8');
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: `http://localhost/${fixture}` });
  for (const source of sources) dom.window.eval(source);
  const api = /** @type {MarginOverlayNamespace} */ (/** @type {any} */ (dom.window).MarginOverlay);
  return { document: dom.window.document, api };
}

/**
 * @param {string} fixture  File name in tests/fixtures.
 * @param {Partial<Settings>} [settingsPatch]
 * @param {Rule[]} [rules]
 */
function detect(fixture, settingsPatch = {}, rules = []) {
  const { document, api } = load(fixture);
  const settings = { ...DEFAULT_SETTINGS, ...settingsPatch };
  const candidates = api.detect.detectCandidates(document.body, { settings, rules });
  return {
    document,
    candidates,
    summary: plain(candidates.map((c) => ({
      raw: c.token.raw,
      value: c.token.value,
      n: c.n,
      approximate: c.nApproximate,
      tier: api.detect.tierOf(c.confidence),
      table: c.valueElement.closest('[id]')?.id,
    }))),
  };
}

test('1. plain table: every win rate is paired with its game count', () => {
  const { summary } = detect('01-plain-table.html');
  assert.deepEqual(
    summary.map((s) => [s.raw, s.n, s.tier]),
    [
      ['51.8%', 1024, 'ok'],
      ['54.6%', 4812, 'ok'],
      ['46.1%', 9310, 'ok'],
      ['58.3%', 24, 'ok'],
      ['50.2%', 15402, 'ok'],
    ]
  );
});

test('1. the annotated element is the cell and the Range covers exactly the number', () => {
  const { candidates } = detect('01-plain-table.html');
  const first = candidates[0];
  assert.equal(first.valueElement.tagName, 'TD');
  const range = first.valueElement.ownerDocument.createRange();
  range.setStart(first.position.startNode, first.position.startOffset);
  range.setEnd(first.position.endNode, first.position.endOffset);
  assert.equal(range.toString(), '51.8%');
  assert.deepEqual(plain(first.metric), { name: 'Win rate', valueType: 'rate', reference: 0.5, scale: 'percent' });
});

test('2. ARIA grid with "WR" and "Matches"', () => {
  const { summary } = detect('02-aria-grid.html');
  assert.deepEqual(
    summary.map((s) => [s.raw, s.n]),
    [
      ['52.3%', 1234],
      ['49.7%', 2051],
      ['50.9%', 877],
      ['47.5%', 3390],
    ]
  );
});

test('3. pseudo-table with generated class names, split numbers and rounded "Picks"', () => {
  const { summary, candidates } = detect('03-pseudo-table-hashed.html');
  assert.deepEqual(
    summary.map((s) => [s.value, s.n, s.approximate]),
    [
      [52.4, 1500, true],
      [49.1, 842, false],
      [50.6, 2300, true],
      [48.8, 310, false],
    ]
  );
  // "<span>52.4</span>%": the Range spans two text nodes, so the cell div holds the attribute.
  assert.equal(candidates[0].position.startNode === candidates[0].position.endNode, false);
  assert.equal(candidates[0].valueElement.textContent, '52.4%');
});

test('5. German page: "51,2 %" and "12.345 Spiele"', () => {
  const { summary } = detect('05-german.html');
  assert.deepEqual(
    summary.map((s) => [s.value, s.n]),
    [
      [51.2, 12345],
      [53.8, 8210],
      [47.9, 1004],
    ]
  );
  const { candidates } = detect('05-german.html');
  assert.equal(candidates[0].lang, 'de');
});

test('7. pick rate and ban rate are not annotated, the win rate is', () => {
  const { summary } = detect('07-pick-ban-win.html');
  assert.deepEqual(
    summary.map((s) => s.raw),
    ['49.2%', '50.4%', '51.1%']
  );
});

test('8. noise: nothing is annotated, not even as a low-confidence match', () => {
  assert.deepEqual(detect('08-noise.html').summary, []);
  assert.deepEqual(detect('08-noise.html', { showLowConfidence: true }).summary, []);
});

test('9. headerless table: columns inferred with lower confidence', () => {
  const { summary } = detect('09-headerless.html');
  assert.deepEqual(
    summary.map((s) => [s.table, s.raw, s.n, s.tier]),
    [
      ['headerless', '51.8%', 1024, 'weak'],
      ['headerless', '54.6%', 4812, 'weak'],
      ['headerless', '46.1%', 9310, 'weak'],
      ['headerless', '58.3%', 240, 'weak'],
      ['headerless', '50.2%', 15402, 'weak'],
    ]
  );
});

test('9. an ambiguous headerless table only shows up as low confidence', () => {
  const ambiguous = detect('09-headerless.html', { showLowConfidence: true }).summary.filter((s) => s.table === 'ambiguous');
  assert.equal(ambiguous.length, 10);
  assert.ok(ambiguous.every((s) => s.tier === 'lowconf'));
});

test('10. re-sorting table: the rendered rows are detected', () => {
  // The fixture's script doesn't run here, so fill the table like it would.
  const html = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', '10-resort.html'), 'utf8');
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'http://localhost/10-resort.html' });
  for (const source of sources) dom.window.eval(source);
  const api = /** @type {MarginOverlayNamespace} */ (/** @type {any} */ (dom.window).MarginOverlay);
  const candidates = api.detect.detectCandidates(dom.window.document.body, { settings: DEFAULT_SETTINGS });
  assert.deepEqual(
    plain(candidates.map((c) => c.token.raw)),
    ['51.8%', '54.6%', '46.1%', '58.3%']
  );
});

test('11. a WPA column of plain signed decimals is ignored by automatic detection', () => {
  assert.deepEqual(detect('11-wpa.html').summary, []);
  assert.deepEqual(detect('11-wpa.html', { showLowConfidence: true }).summary, []);
});

test('the win-rate reference follows the setting', () => {
  const { candidates } = detect('01-plain-table.html', { winRateReference: 52 });
  assert.equal(candidates[0].metric.reference, 0.52);
});

test('4. signed changes in a win-rate column get the change metric, around 0', () => {
  const { summary, candidates } = detect('04-deltas.html');
  // Column by column: the win rates first, then their changes.
  assert.deepEqual(
    summary.map((s) => [s.raw, s.n]),
    [
      ['52.1%', 14210],
      ['49.4%', 9880],
      ['53.0%', 640],
      ['46.2%', 2415],
      ['+1.3%', 14210],
      ['\u22120.6%', 9880],
      ['+2.1%', 640],
      ['\u22123.4%', 2415],
    ]
  );
  const change = candidates.find((c) => c.token.raw === '+1.3%');
  assert.deepEqual(plain(change?.metric), { name: 'Win rate \u0394', valueType: 'change', reference: 0, scale: 'percent' });
  assert.equal(candidates.find((c) => c.token.raw === '52.1%')?.metric.valueType, 'rate');
});

test('6. cards: label + value + games outside tables', () => {
  const { summary, candidates } = detect('06-cards.html');
  assert.deepEqual(
    summary.map((s) => [s.raw, s.n]),
    [
      ['51.2%', 123456],
      ['53.4%', 812],
      ['48.9%', 2045],
    ]
  );
  assert.ok(candidates.every((c) => c.strategy === 'proximity'));
  assert.ok(candidates.every((c) => c.confidence >= 0.7));
});

/**
 * What teach mode would store after clicking these two elements.
 * @param {string} fixture
 * @param {string} valueSelector
 * @param {string} sampleSelector
 * @param {Metric} metric
 * @returns {Rule}
 */
function teachRule(fixture, valueSelector, sampleSelector, metric) {
  const { document, api } = load(fixture);
  const shape = api.taught.deriveShape(
    /** @type {Element} */ (document.querySelector(valueSelector)),
    /** @type {Element} */ (document.querySelector(sampleSelector))
  );
  assert.ok(shape);
  return plain({ id: 'r', hostname: 'localhost', pathPattern: '*', ...shape, metric, createdAt: 0, version: 1 });
}

const WPA = { name: 'WPA', valueType: /** @type {const} */ ('change'), reference: 0, scale: /** @type {const} */ ('percent') };

test('11. teaching one WPA cell finds the whole column, with stable selectors', () => {
  const rule = teachRule('11-wpa.html', '#wpa tbody tr:nth-child(2) td:nth-child(2)', '#wpa tbody tr:nth-child(2) td:nth-child(3)', WPA);
  assert.deepEqual([rule.rowSelector, rule.valuePath, rule.nPath], ['#wpa > tbody > tr', ':scope > td:nth-of-type(2)', ':scope > td:nth-of-type(3)']);

  const { summary, candidates } = detect('11-wpa.html', {}, [rule]);
  assert.deepEqual(summary.map((s) => [s.raw, s.n]), [['+0.8', 640], ['\u22121.2', 1210], ['+2.80', 1500], ['\u22122.09', 980]]);
  assert.ok(candidates.every((c) => c.strategy === 'rule' && c.metric.name === 'WPA'));
});

test('3. a rule on hashed class names uses structure instead of the hashes', () => {
  const rule = teachRule('03-pseudo-table-hashed.html', '#pseudo > div:nth-child(3) > div:nth-child(2)', '#pseudo > div:nth-child(3) > div:nth-child(3)', {
    name: 'WR',
    valueType: 'rate',
    reference: 0.5,
    scale: 'percent',
  });
  assert.equal(rule.rowSelector, '#pseudo > div');
  assert.ok(!/css-|sc-|kJhGfD/.test(rule.rowSelector));
  const { summary } = detect('03-pseudo-table-hashed.html', {}, [rule]);
  assert.deepEqual(summary.map((s) => [s.raw, s.n]), [['52.4%', 1500], ['49.1%', 842], ['50.6%', 2300], ['48.8%', 310]]);
});

test('rules come first: a taught metric replaces the automatic one for the same value', () => {
  const rule = teachRule('01-plain-table.html', '#plain tbody tr:nth-child(1) td:nth-child(3)', '#plain tbody tr:nth-child(1) td:nth-child(4)', {
    name: 'Win rate vs 52%',
    valueType: 'rate',
    reference: 0.52,
    scale: 'percent',
  });
  const { candidates } = detect('01-plain-table.html', {}, [rule]);
  assert.equal(candidates.length, 5);
  assert.ok(candidates.every((c) => c.strategy === 'rule' && c.metric.reference === 0.52));
});

test('a damaged selector in an imported rule finds nothing instead of throwing', () => {
  const rule = { ...teachRule('11-wpa.html', '#wpa tbody tr td:nth-child(2)', '#wpa tbody tr td:nth-child(3)', WPA), rowSelector: 'tr[[' };
  assert.deepEqual(detect('11-wpa.html', {}, [rule]).summary, []);
});

// ---------------------------------------------------------------- structures found on real sites

test('13. a rank column is never read as the game count', () => {
  assert.deepEqual(detect('13-rank-column.html', { showLowConfidence: true }).summary, []);
});

test('14. win rates without "%": tables, and strips of cards with the labels on the left', () => {
  const { summary, candidates } = detect('14-bare-numbers.html');
  assert.deepEqual(
    summary.map((s) => [s.raw, s.n]),
    [
      ['52.70', 204883],
      ['50', 249199],
      ['47.99', 323591],
      ['52.65', 12814],
      ['54.30', 11562],
      ['49.03', 9],
    ]
  );
  assert.ok(candidates.every((c) => c.metric.reference === 0.5 && c.metric.scale === 'percent'));
});

test('15. a header with fewer cells is matched from the right, and the first row counts too', () => {
  const { summary } = detect('15-uneven-header.html');
  assert.deepEqual(
    summary.map((s) => [s.raw, s.n]),
    [
      ['55.1%', 4052],
      ['53.4%', 2557],
      ['52.9%', 3276],
      ['52.8%', 1721],
    ]
  );
});

test('16. wins and losses give the game count when they match the shown percentage', () => {
  const { summary, candidates } = detect('16-records.html');
  assert.deepEqual(
    summary.map((s) => [s.raw, s.n]),
    [
      ['.780', 82],
      ['.610', 82],
      ['.305', 82],
      ['52.29%', 13176],
      ['47.04%', 9316],
      ['50.49%', 8193],
      ['61.9%', 370],
    ]
  );
  assert.equal(candidates[0].metric.scale, 'fraction');
  assert.equal(candidates[0].metric.reference, 0.5);
});

test('17. first-blood rates, win probability, WPA and averages are left alone', () => {
  assert.deepEqual(detect('17-not-win-rates.html', { showLowConfidence: true }).summary, []);
});

test('18. tiles: the win rate and its change use the games tile, the average does not', () => {
  const { summary, candidates } = detect('18-tiles.html');
  const found = Object.fromEntries(candidates.map((c) => [c.token.raw, c]));
  assert.deepEqual(Object.keys(found).sort(), ['1.58%', '50.21%', '51.86%', '52.98%']);
  assert.equal(found['52.98%'].n, 324012);
  assert.equal(found['1.58%'].n, 324012);
  assert.deepEqual(plain(found['1.58%'].metric), { name: 'Win rate \u0394', valueType: 'change', reference: 0, scale: 'percent' });
  assert.deepEqual(summary.filter((s) => s.table === 'shared').map((s) => [s.raw, s.n]), [['51.86%', 2038], ['50.21%', 958]]);
});

test('9. percentages without any header are not called win rates, so nothing is compared with 50%', () => {
  const { candidates } = detect('09-headerless.html');
  assert.ok(candidates.length > 0 && candidates.every((c) => c.metric.reference === null && c.metric.name === 'Rate'));
});

test('no automatic match on any fixture compares something with 50% unless a win rate is named or proven', () => {
  const names = fs.readdirSync(path.join(ROOT, 'tests', 'fixtures')).filter((name) => /^\d\d-/.test(name));
  for (const name of names) {
    for (const { metric } of detect(name, { showLowConfidence: true }).candidates) {
      if (metric.name === 'Win rate') assert.equal(metric.valueType, 'rate', name);
      else assert.notEqual(metric.reference, 0.5, `${name}: ${metric.name}`);
    }
  }
});

test('teach mode only suggests 50% for win rates, never for WPA or an unlabelled small number', () => {
  const { api } = load('19-wpa-cards.html');
  /** @param {string[]} values */
  const pairs = (values) => /** @type {any} */ (values.map((value) => ({ token: api.parse.parseMetricValue(value) })));
  /** @param {string[]} values @param {string} label */
  const guess = (values, label) => plain(api.teach.guessMetric(pairs(values), label));
  const change = { valueType: 'change', reference: '0', scale: 'percent' };
  assert.deepEqual(guess(['+0.10', '-1.33'], ''), change);
  assert.deepEqual(guess(['0.8', '1.2'], 'WPA'), change, 'the name decides when no sign is shown');
  assert.deepEqual(guess(['0.8', '1.2'], ''), { valueType: 'rate', reference: 'none', scale: 'percent' });
  assert.deepEqual(guess(['12.1%', '8.4%'], 'Pick Rate'), { valueType: 'rate', reference: 'none', scale: 'percent' });
  assert.deepEqual(guess(['52.1%', '48.4%'], ''), { valueType: 'rate', reference: '50', scale: 'percent' });
  assert.deepEqual(guess(['0.523', '0.481'], 'Win Rate'), { valueType: 'rate', reference: '50', scale: 'fraction' });
});

/**
 * What is found in a small piece of HTML, as "value/games", and nothing compared with 50% by mistake.
 * @param {string} body
 * @returns {string[]}
 */
function pairsIn(body) {
  const dom = new JSDOM(`<!doctype html><html lang="en"><body>${body}</body></html>`, { runScripts: 'outside-only', url: 'http://localhost/' });
  for (const source of sources) dom.window.eval(source);
  const api = /** @type {MarginOverlayNamespace} */ (/** @type {any} */ (dom.window).MarginOverlay);
  return plain(api.detect.detectCandidates(dom.window.document.body, { settings: DEFAULT_SETTINGS, rules: [] }).map((c) => `${c.token.raw}/${c.n}`));
}

/**
 * @param {string[] | string} header  Column names, or the rows of a <thead>.
 * @param {string[][]} rows
 */
function tableOf(header, rows) {
  const head = typeof header === 'string' ? header : `<tr>${header.map((name) => (name.startsWith('<th') ? name : `<th>${name}</th>`)).join('')}</tr>`;
  return `<table><thead>${head}</thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

test('several win-rate columns each get their own games', () => {
  const rows = [['Ahri', '51.8%', '1,024', '55.0%', '80'], ['Zed', '49.1%', '2,310', '47.2%', '95'], ['Lux', '50.6%', '3,900', '52.2%', '60']];
  const expected = ['51.8%/1024', '49.1%/2310', '50.6%/3900', '55.0%/80', '47.2%/95', '52.2%/60'].sort();
  assert.deepEqual(pairsIn(tableOf(['Champion', 'Win Rate', 'Games', 'Win Rate', 'Games'], rows)).sort(), expected);
  const grouped = '<tr><th rowspan="2">Champion</th><th colspan="2">Blue</th><th colspan="2">Red</th></tr><tr><th>WR</th><th>Games</th><th>WR</th><th>Games</th></tr>';
  assert.deepEqual(pairsIn(tableOf(grouped, rows)).sort(), expected);
  const gamesFirst = rows.map(([name, a, b, c, d]) => [name, b, a, d, c]);
  assert.deepEqual(pairsIn(tableOf(['Champion', 'Games', 'Win Rate', 'Games', 'Win Rate'], gamesFirst)).sort(), expected);
});

test('columns that count something else are never the games', () => {
  const rows = (/** @type {string[]} */ last) => last.map((cell, i) => [`C${i}`, ['412', '231', '90'][i], ['51.8%', '49.8%', '55.8%'][i], cell]);
  const expected = ['51.8%/412', '49.8%/231', '55.8%/90'];
  assert.deepEqual(pairsIn(tableOf(['Champion', 'Games', 'Win rate', 'Last played'], rows(['3 days ago', '5 days ago', '12 days ago']))), expected);
  assert.deepEqual(pairsIn(tableOf(['Champion', 'Games', 'Win rate', 'Hours played'], rows(['30', '5', '12']))), expected);
  assert.deepEqual(pairsIn(tableOf(['Champion', 'Rank', 'Win rate', 'Ban count'], rows(['300', '513', '1200']))), []);
  assert.deepEqual(
    pairsIn(tableOf(['Team', 'W', 'L', 'Win%', 'Last 10 games'], [['A', '50', '32', '.610', '7-3'], ['B', '41', '41', '.500', '5-5'], ['C', '30', '52', '.366', '2-8']])),
    ['.610/82', '.500/82', '.366/82']
  );
});

test('estimates and effects are never treated as win rates', () => {
  const headers = [
    'WPA', 'cWPA', 'Win Rate Added', 'Win% Added', 'Win Impact', 'Impact on Win Rate', 'Win Contribution', 'Win Rate vs Avg', 'Win% above expected',
    'Expected Win %', 'Predicted Win Rate', 'Win Expectancy', 'Win Odds', '<th title="Win Probability Added">Win %</th>', '<th aria-label="WPA">WR+</th>',
  ];
  for (const header of headers) {
    assert.deepEqual(pairsIn(tableOf(['Rune', header, 'Games'], [['A', '1.8%', '300'], ['B', '48.8%', '513'], ['C', '52.3%', '1200']])), [], header);
  }
  for (const card of ['Expected win rate 61% · 40 games', 'Win expectancy 61% · 40 games', 'Win rate added 1.8% · 400 games']) {
    assert.deepEqual(pairsIn(`<div>${card}</div>`), [], card);
  }
});

test('two percentages in one cell are left alone, whichever comes first', () => {
  assert.deepEqual(pairsIn(tableOf(['Champion', 'Pick / Win', 'Games'], [['A', '12.1% / 51.8%', '300'], ['B', '9.2% / 49.8%', '513'], ['C', '8.8% / 55.8%', '1200']])), []);
});

test('cards: the count is the one that belongs to the word', () => {
  /** @type {[string, string[]][]} */
  const cards = [
    ['Win rate 52.1% <b>320 games</b> <i>14 kills</i>', ['52.1%/320']],
    ['Win rate 53.1% · Played 3 hours ago', []],
    ['<i>Level 18</i> <b>320 games</b> 52.1% win rate', []], // could be 18,320
    ['Last 20 games · Win rate 61% · 412 games', ['61%/412']],
    ['Best of 3 matches · Win rate 61%', []],
    ['Win rate 61% · 412 matches · 20 games lost', ['61%/412']],
    ['Win rate 61% · Games: 412', ['61%/412']],
    ["Win rate 61% · 1'234 games", ['61%/1234']],
    ['Win rate 61% · 1 234 games', []],
    ['<p>Win rate as blue 52%</p><p>Win rate as red 48%</p><p>Blue games 100</p><p>Red games 300</p>', []],
  ];
  for (const [card, expected] of cards) assert.deepEqual(pairsIn(`<div>${card}</div>`), expected, card);
});

test('teach mode reads the header right above the column, also under a group', () => {
  const dom = new JSDOM(
    `<!doctype html><html lang="en"><body>${tableOf(
      '<tr><th rowspan="2">Rune</th><th colspan="2">Impact</th><th rowspan="2">Win rate</th><th rowspan="2">Picks</th></tr><tr><th>GPA</th><th>WPA</th></tr>',
      [['A', '1.1', '0.8', '51%', '300'], ['B', '1.2', '1.4', '52%', '400']]
    )}</body></html>`,
    { runScripts: 'outside-only', url: 'http://localhost/' }
  );
  for (const source of sources) dom.window.eval(source);
  const api = /** @type {MarginOverlayNamespace} */ (/** @type {any} */ (dom.window).MarginOverlay);
  const cell = /** @type {Element} */ (dom.window.document.querySelector('tbody td:nth-child(3)'));
  assert.equal(api.teach.labelFor(cell), 'Impact WPA');
});
