// @ts-check
/**
 * The table strategy: finds win rate + game count columns in tables.
 *
 * Three kinds of table are understood:
 * - real <table> elements,
 * - ARIA grids (role=table/grid/treegrid with role=row and cell roles),
 * - "pseudo-tables": a container with ≥ 3 sibling rows that share a tag, a
 *   stable class signature and a child count, which is what most stats sites
 *   build. A strip of cards with the labels on its left is the same thing
 *   turned sideways: every card is a "row", the label block is the header.
 *
 * Columns are recognised by their header (keywords in shared/keywords.js). Without
 * a header, they are inferred from the values, with lower confidence.
 */

/**
 * @typedef {(Element | null)[]} GridRow  Cells by column index; null where a row has no cell for that column.
 */

/**
 * @typedef {{ text: string, hint: string, group: Element | null }} HeaderLabel  A header's own text, its title / aria-label, and the
 *   header above it that spans several columns ("Blue side"), if any.
 */

/**
 * @typedef {object} TableModel
 * @property {Element} container
 * @property {HeaderLabel[] | null} labels  Header label per column, or null if the table has no header row.
 * @property {GridRow[]} rows  Body rows.
 * @property {boolean} [loose]  The header was found outside the rows' container, or has another number of cells than
 *   the rows (then its columns are matched from the right). Its columns need more proof.
 */

/**
 * How a column writes its rates.
 * - percent: "52.7%".
 * - bare: the same number without "%", "52.70".
 * - fraction: "0.527" or ".527".
 * @typedef {'percent' | 'bare' | 'fraction'} ValueStyle
 */

/**
 * Where a row's game count comes from.
 * - column: a column of counts.
 * - phrase: a cell that says "2,038 games" next to something else.
 * - record: a cell that says "229W 141L" or "6890 - 5977 - 309".
 * - winsLosses: a column of wins and a column of losses, added up.
 * @typedef {{ kind: 'column' | 'phrase' | 'record', index: number } | { kind: 'winsLosses', wins: number, losses: number }} SampleSource
 */

/**
 * @typedef {object} ColumnPair
 * @property {number} valueColumn
 * @property {ValueStyle} style
 * @property {'winRate' | 'change' | 'unknown'} meaning  unknown: guessed from the values alone, so nothing says it's a win rate.
 * @property {SampleSource} sample
 * @property {number} confidence
 */

(function (root) {
  'use strict';

  const MIN_ROWS = 3;
  /** Guessing columns from values alone needs more evidence than a header. */
  const MIN_ROWS_WITHOUT_HEADER = 5;
  /** Share of body rows that must parse for a column to count as win rates or game counts. */
  const MIN_PARSED_SHARE = 0.6;
  /** Signed percentages beyond this aren't win-rate changes (a +45% would be something else). */
  const MAX_DELTA = 30;
  /** Classifying columns looks at this many rows; a 2,000-row table needs no more evidence. */
  const CLASSIFY_SAMPLE_ROWS = 60;
  const HEADERLESS_CONFIDENCE = 0.75;
  const AMBIGUOUS_HEADERLESS_CONFIDENCE = 0.55;
  /** Wins and losses that add up to the shown percentage prove what the column is. */
  const VERIFIED_CONFIDENCE = 0.95;
  /** How far up from the rows a separate header may sit. */
  const HEADER_LEVELS = 2;
  /** A block with more text or elements than this isn't a header. */
  const MAX_HEADER_TEXT = 600;
  const MAX_HEADER_ELEMENTS = 400;

  const ARIA_TABLE = '[role="table"], [role="grid"], [role="treegrid"]';
  const ARIA_CELL = '[role="cell"], [role="gridcell"], [role="columnheader"], [role="rowheader"]';

  // ---------------------------------------------------------------- reading tables

  /**
   * @param {Element} cell
   * @param {string} attribute  colspan or rowspan
   */
  function spanOf(cell, attribute) {
    return Math.min(1000, Math.max(1, Number(cell.getAttribute(attribute)) || 1));
  }

  /**
   * Places the cells of each row by column. A cell that spans several columns
   * or rows is repeated in each of them.
   * @param {Element[][]} rows
   * @returns {GridRow[]}
   */
  function toGrid(rows) {
    /** Cells reaching down from earlier rows, by column. @type {({ cell: Element, rowsLeft: number } | undefined)[]} */
    const reachingDown = [];
    return rows.map((cells) => {
      /** @type {GridRow} */
      const row = [];
      const fillFromAbove = () => {
        for (let above = reachingDown[row.length]; above && above.rowsLeft > 0; above = reachingDown[row.length]) {
          above.rowsLeft--;
          row.push(above.cell);
        }
      };
      for (const cell of cells) {
        fillFromAbove();
        const rowsLeft = spanOf(cell, 'rowspan') - 1;
        for (let i = Math.min(20, spanOf(cell, 'colspan')); i > 0; i--) {
          reachingDown[row.length] = { cell, rowsLeft };
          row.push(cell);
        }
      }
      fillFromAbove();
      return row;
    });
  }

  /**
   * One label per column, joining stacked header rows ("Blue side" over "Win rate").
   * @param {GridRow[]} headerRows
   * @returns {HeaderLabel[] | null}
   */
  function labelsOf(headerRows) {
    if (headerRows.length === 0) return null;
    const width = Math.max(...headerRows.map((row) => row.length));
    /** @type {HeaderLabel[]} */
    const labels = [];
    for (let column = 0; column < width; column++) {
      const cells = new Set(headerRows.map((row) => row[column]).filter((cell) => cell !== null && cell !== undefined));
      const { text } = MarginOverlay;
      const top = headerRows[0][column];
      labels.push({
        text: [...cells].map((cell) => text.textOf(cell)).join(' '),
        hint: [...cells].map((cell) => text.hintOf(cell)).join(' ').trim(),
        group: headerRows.length > 1 && top && spanOf(top, 'colspan') > 1 ? top : null,
      });
    }
    return labels;
  }

  /**
   * @param {HTMLTableElement} table
   * @returns {TableModel}
   */
  function htmlTableModel(table) {
    /** @type {Element[][]} */
    const headerRows = [];
    /** @type {Element[][]} */
    const bodyRows = [];
    for (const row of table.rows) {
      const cells = [...row.cells];
      const inHead = row.parentElement?.tagName === 'THEAD';
      const allHeaderCells = cells.length > 0 && cells.every((cell) => cell.tagName === 'TH');
      // Header rows are in <thead>, or are leading rows made only of <th>.
      if (inHead || (bodyRows.length === 0 && allHeaderCells)) headerRows.push(cells);
      else if (cells.some((cell) => cell.tagName === 'TD')) bodyRows.push(cells);
    }
    return { container: table, labels: labelsOf(toGrid(headerRows)), rows: toGrid(bodyRows) };
  }

  /**
   * @param {Element} grid  An element with role=table, grid or treegrid.
   * @returns {TableModel}
   */
  function ariaGridModel(grid) {
    /** @type {Element[][]} */
    const headerRows = [];
    /** @type {Element[][]} */
    const bodyRows = [];
    for (const row of grid.querySelectorAll('[role="row"]')) {
      if (row.closest(ARIA_TABLE) !== grid) continue; // a row of a nested grid
      const cells = [...row.querySelectorAll(ARIA_CELL)].filter((cell) => cell.closest('[role="row"]') === row);
      if (cells.some((cell) => cell.getAttribute('role') === 'columnheader')) headerRows.push(cells);
      else bodyRows.push(cells);
    }
    return { container: grid, labels: labelsOf(toGrid(headerRows)), rows: toGrid(bodyRows) };
  }

  /**
   * Rows of a pseudo-table look alike: same tag, same stable classes, same number of cells.
   * Generated class names are left out, because they differ between otherwise identical rows.
   * @param {Element} row
   * @returns {string}
   */
  function rowSignature(row) {
    return `${row.tagName}|${MarginOverlay.keywords.stableClassNames(row.classList).join('.')}|${row.childElementCount}`;
  }

  /**
   * @param {Element} row  A possible header row.
   * @returns {{ winRate: boolean, sample: boolean }}  Which known columns it names. A row holding a percentage names none.
   */
  function columnsNamedBy(row) {
    const { keywords, parse, text } = MarginOverlay;
    let winRate = false;
    let sample = false;
    for (const cell of row.children) {
      const label = text.textOf(cell);
      if (parse.parsePercent(label)) return { winRate: false, sample: false };
      const names = keywords.classifyHeader(label, text.hintOf(cell));
      winRate ||= names.winRate > 0;
      sample ||= names.sample > 0;
    }
    return { winRate, sample };
  }

  /**
   * Blocks before the rows that could hold their header: the siblings just
   * before them, and what comes just before their container (or its parent).
   * @param {Element} firstRow
   * @returns {Element[]}
   */
  function headerSources(firstRow) {
    /** @type {Element[]} */
    const sources = [];
    for (let sibling = firstRow.previousElementSibling, i = 0; sibling && i < 3; sibling = sibling.previousElementSibling, i++) sources.push(sibling);
    let container = firstRow.parentElement;
    for (let level = 0; container && level < HEADER_LEVELS; level++, container = container.parentElement) {
      if (container.previousElementSibling) sources.push(container.previousElementSibling);
    }
    return sources;
  }

  /**
   * Finds the header of a pseudo-table: its first row, or a row in one of the
   * blocks before it. A header may have fewer or more cells than the rows (an
   * icon, a rank); then the last ones belong together, and both the win rate
   * and the games must be named.
   * @param {Element[]} rows
   * @returns {{ header: Element | null, bodyRows: Element[] }}
   */
  function findPseudoHeader(rows) {
    const { text, keywords, parse } = MarginOverlay;
    const [first] = rows;
    const inFirst = columnsNamedBy(first);
    if (inFirst.winRate || inFirst.sample) return { header: first, bodyRows: rows.slice(1) };

    /** @type {Element | null} */
    let uneven = null;
    for (const source of headerSources(first)) {
      const sourceText = text.textOf(source);
      // A block that holds percentages is other content, not the header of these rows.
      if (sourceText.length > MAX_HEADER_TEXT || parse.parsePercent(sourceText)) continue;
      const names = keywords.classifyLabel(sourceText);
      if (names.winRate === 0 && names.sample === 0 && !source.querySelector('[title], [aria-label]')) continue;
      const inside = source.getElementsByTagName('*');
      if (inside.length > MAX_HEADER_ELEMENTS) continue;
      for (const candidate of [source, ...inside].reverse()) {
        if (candidate.childElementCount < 2) continue;
        const named = columnsNamedBy(candidate);
        if (candidate.childElementCount === first.childElementCount && (named.winRate || named.sample)) return { header: candidate, bodyRows: rows };
        if (!uneven && named.winRate && named.sample) uneven = candidate;
      }
    }
    return { header: uneven, bodyRows: rows };
  }

  /**
   * Makes a list this long by adding or dropping entries at the start.
   * @template T
   * @param {T[]} list
   * @param {number} width
   * @param {T} filler
   * @returns {T[]}
   */
  function alignRight(list, width, filler) {
    return list.length >= width ? list.slice(list.length - width) : [...Array(width - list.length).fill(filler), ...list];
  }

  /**
   * Rows that belong to the group but are built a little differently, such as
   * a first row with an extra picture.
   * @param {Element[]} rows
   * @param {Element | null} header
   * @returns {Element[]}  The group and those rows, in page order.
   */
  function withOddRows(rows, header) {
    const { keywords } = MarginOverlay;
    const [first] = rows;
    const classes = new Set(keywords.stableClassNames(first.classList));
    const group = new Set(rows);
    return [...(first.parentElement?.children ?? [])].filter(
      (element) =>
        group.has(element) ||
        (element !== header &&
          !element.contains(header) &&
          element.tagName === first.tagName &&
          element.childElementCount >= 2 &&
          Math.abs(element.childElementCount - first.childElementCount) <= 2 &&
          [...element.classList].some((name) => classes.has(name)))
    );
  }

  /**
   * Pseudo-tables directly inside this container (there can be more than one group of rows).
   * @param {Element} container
   * @returns {TableModel[]}
   */
  function pseudoTableModels(container) {
    /** @type {Map<string, Element[]>} */
    const groups = new Map();
    for (const child of container.children) {
      if (child.childElementCount < 2) continue;
      const signature = rowSignature(child);
      const group = groups.get(signature);
      if (group) group.push(child);
      else groups.set(signature, [child]);
    }

    /** @type {TableModel[]} */
    const models = [];
    for (const rows of groups.values()) {
      if (rows.length < MIN_ROWS || !/\d/.test(rows[1].textContent ?? '')) continue;
      const { header, bodyRows } = findPseudoHeader(rows);
      const width = rows[0].childElementCount;
      const labels = header && labelsOf([[...header.children]]);
      models.push({
        container,
        labels: labels && alignRight(labels, width, { text: '', hint: '', group: null }),
        loose: header !== null && (header.parentElement !== container || header.childElementCount !== width),
        rows: (header ? withOddRows(bodyRows, header) : bodyRows).map((row) => alignRight(/** @type {GridRow} */ ([...row.children]), width, null)),
      });
    }
    return models;
  }

  /**
   * Every table, ARIA grid and pseudo-table inside the scope.
   * @param {Element} scope
   * @returns {TableModel[]}
   */
  function findTableModels(scope) {
    const all = [scope, ...scope.querySelectorAll('*')];
    /** @type {TableModel[]} */
    const models = [];
    for (const element of all) {
      if (element.tagName === 'TABLE') {
        models.push(htmlTableModel(/** @type {HTMLTableElement} */ (element)));
      } else if (element.matches(ARIA_TABLE)) {
        models.push(ariaGridModel(element));
      } else if (element.childElementCount >= MIN_ROWS && !element.closest(`table, ${ARIA_TABLE}`)) {
        models.push(...pseudoTableModels(element));
      }
    }
    return models;
  }

  /**
   * The header above a cell of a table or ARIA grid, for teach mode.
   * @param {Element} element  The cell or something inside it.
   * @returns {{ text: string, hint: string } | null}
   */
  function columnLabelOf(element) {
    const container = element.closest(`table, ${ARIA_TABLE}`);
    if (!container) return null;
    const model = container.tagName === 'TABLE' ? htmlTableModel(/** @type {HTMLTableElement} */ (container)) : ariaGridModel(container);
    for (const row of model.rows) {
      const column = row.findIndex((cell) => cell?.contains(element));
      if (column === -1) continue;
      if (model.labels) return model.labels[column] ?? null;
      // Older pages write the header with ordinary cells.
      const first = model.rows[0][column];
      const text = first && row !== model.rows[0] ? MarginOverlay.text.textOf(first) : '';
      return text && !/\d/.test(text) ? { text, hint: '' } : null;
    }
    return null;
  }

  // ---------------------------------------------------------------- recognising columns

  /**
   * @typedef {object} ColumnFacts
   * @property {number} index
   * @property {import('../../shared/keywords.js').LabelClass | null} label  null if nothing is written above the column.
   * @property {boolean} labelHasPercent  The header itself says "%", so whole numbers below it can be percentages.
   * @property {number} percentShare  Rows holding an unsigned percentage between 0 and 100.
   * @property {number} midPercentShare  Rows holding a percentage between 20 and 80 (win-rate territory).
   * @property {number} pairShare  Rows holding two or more unsigned percentages ("12.1% / 51.8%").
   * @property {number} countShare  Rows holding a whole count ≥ 1 and no percentage.
   * @property {number} bigCountShare  Rows holding a count ≥ 10.
   * @property {number} deltaShare  Rows holding a signed percentage within ±30 ("+2.1%").
   * @property {number} bareShare  Rows holding a number without "%" that could be a rate or change ("52.70").
   * @property {number} bareMax  The largest of those, ignoring signs.
   */

  /**
   * @param {TableModel} model
   * @param {string} lang
   * @returns {ColumnFacts[]}
   */
  function columnFacts(model, lang) {
    const { parse, text, keywords } = MarginOverlay;
    const sample = model.rows.slice(0, CLASSIFY_SAMPLE_ROWS);
    const width = Math.max(model.labels?.length ?? 0, ...sample.map((row) => row.length));
    /** @type {ColumnFacts[]} */
    const facts = [];
    for (let index = 0; index < width; index++) {
      const header = model.labels?.[index];
      const label = header && (header.text.trim() || header.hint) ? keywords.classifyHeader(header.text, header.hint) : null;
      let rowsWithCell = 0;
      let percents = 0;
      let midPercents = 0;
      let percentPairs = 0;
      let counts = 0;
      let bigCounts = 0;
      let deltas = 0;
      let bare = 0;
      let bareMax = 0;
      for (const row of sample) {
        const cell = row[index];
        if (!cell) continue;
        rowsWithCell++;
        const cellText = text.textOf(cell);
        const percent = parse.parsePercent(cellText);
        if (percent && percent.kind === 'percent' && percent.value <= 100) {
          percents++;
          if (cellText.indexOf('%') !== cellText.lastIndexOf('%') && parse.findNumbers(cellText, { lang }).filter((t) => t.kind === 'percent').length > 1) percentPairs++;
          if (percent.value >= 20 && percent.value <= 80) midPercents++;
          continue;
        }
        if (percent && percent.kind === 'delta' && Math.abs(percent.value) <= MAX_DELTA) {
          deltas++;
          continue;
        }
        const plain = parse.parsePlainRate(cellText, { lang });
        if (plain && Math.abs(plain.value) <= (plain.signed ? MAX_DELTA : 100)) {
          bare++;
          bareMax = Math.max(bareMax, Math.abs(plain.value));
        }
        const count = parse.parseOnlyCount(cellText, { lang });
        if (count && count.value >= 1) {
          counts++;
          if (count.value >= 10) bigCounts++;
        }
      }
      const share = (/** @type {number} */ x) => (rowsWithCell ? x / rowsWithCell : 0);
      facts.push({
        index,
        label,
        labelHasPercent: /%/.test(header?.text ?? ''),
        percentShare: share(percents),
        midPercentShare: share(midPercents),
        pairShare: share(percentPairs),
        countShare: share(counts),
        bigCountShare: share(bigCounts),
        deltaShare: share(deltas),
        bareShare: share(bare),
        bareMax,
      });
    }
    return facts;
  }

  /**
   * How the column writes rates, or null if its cells don't hold any.
   * @param {ColumnFacts} facts
   * @returns {ValueStyle | null}
   */
  function styleOf(facts) {
    if (facts.percentShare + facts.deltaShare >= MIN_PARSED_SHARE) return 'percent';
    // A whole column at or below 1 can't be win rates in percent, so it's 0.52 for 52%.
    // A change stays in points: "+0.8" next to a win rate means 0.8 points.
    if (facts.bareShare >= MIN_PARSED_SHARE) return facts.bareMax <= 1 && !facts.label?.change ? 'fraction' : 'bare';
    if (facts.labelHasPercent && facts.countShare >= MIN_PARSED_SHARE) return 'bare';
    return null;
  }

  /**
   * A column of ranks looks like small counts: 1, 2, 3, … in any order.
   * @param {TableModel} model
   * @param {number} index
   * @param {string} lang
   * @returns {boolean}
   */
  function isRankColumn(model, index, lang) {
    const { parse, text } = MarginOverlay;
    const values = new Set();
    let found = 0;
    for (const row of model.rows) {
      const cell = row[index];
      const count = cell && parse.parseCount(text.textOf(cell), { lang });
      if (!count) continue;
      found++;
      values.add(count.value);
    }
    if (values.size === 0) return false;
    const spread = Math.max(...values) - Math.min(...values);
    return Math.max(...values) <= found || (values.size >= found * 0.8 && spread < found * 1.25);
  }

  /**
   * With a loose header the columns are a guess, so a cell must hold just one
   * number (a change such as "+1.4" may follow). A cell with several numbers is
   * a card of its own, and the label above it doesn't say which one it means.
   * @param {TableModel} model
   * @param {number} index
   * @param {string} lang
   * @returns {boolean}
   */
  function holdsOneNumber(model, index, lang) {
    const { parse, text } = MarginOverlay;
    return model.rows.slice(0, CLASSIFY_SAMPLE_ROWS).every((row) => {
      const cell = row[index];
      return !cell || parse.findNumbers(text.textOf(cell), { lang }).filter((token) => !token.signed).length <= 1;
    });
  }

  /**
   * @param {ColumnFacts} facts
   * @returns {boolean}  The column's own header rules it out as a win rate (pick rate, battery, …).
   */
  function headerForbidsWinRate(facts) {
    return Boolean(facts.label && (facts.label.excluded || facts.label.noise));
  }

  /**
   * Which of these columns belongs to the value. With one win rate, the nearest.
   * With several ("Win Rate | Games | Win Rate | Games"), each has its own games:
   * under the same group header, or on the side where the first win rate has them.
   * @param {number} valueColumn
   * @param {number[]} columns  Columns that could hold the games.
   * @param {number[]} winRates  All win-rate columns of the table.
   * @param {HeaderLabel[] | null} labels
   * @returns {number | null}
   */
  function partnerColumn(valueColumn, columns, winRates, labels) {
    let choices = columns.filter((column) => column !== valueColumn);
    if (choices.length > 1 && winRates.length > 1) {
      const groupOf = (/** @type {number} */ column) => labels?.[column]?.group ?? null;
      const own = groupOf(valueColumn);
      const sameGroup = choices.filter((column) => groupOf(column) === own);
      // The games of another group ("Red side") aren't this value's games.
      choices = sameGroup.length > 0 ? sameGroup : choices.filter((column) => groupOf(column) === null);
      const valuesFirst = Math.min(...winRates) < Math.min(...columns);
      const onThatSide = choices.filter((column) => (valuesFirst ? column > valueColumn : column < valueColumn));
      if (onThatSide.length > 0) choices = onThatSide;
    }
    /** @type {number | null} */
    let best = null;
    for (const column of choices) {
      if (best === null || Math.abs(column - valueColumn) < Math.abs(best - valueColumn)) best = column;
    }
    return best;
  }

  /**
   * Share of rows for which this source gives a count.
   * @param {TableModel} model
   * @param {SampleSource} source
   * @param {string} lang
   */
  function shareWithSample(model, source, lang) {
    const rows = model.rows.slice(0, CLASSIFY_SAMPLE_ROWS);
    return rows.filter((row) => readSample(row, source, lang)).length / Math.max(1, rows.length);
  }

  /**
   * The columns whose cells say "2,038 games" themselves.
   * @param {TableModel} model
   * @param {ColumnFacts[]} facts
   * @param {string} lang
   * @returns {number[]}
   */
  function phraseColumns(model, facts, lang) {
    return facts.map((f) => f.index).filter((index) => shareWithSample(model, { kind: 'phrase', index }, lang) >= MIN_PARSED_SHARE);
  }

  /**
   * Wins and losses that add up to this column's percentages: two columns, or
   * a record such as "229W 141L". Matching numbers are better proof than a header.
   * @param {TableModel} model
   * @param {ColumnFacts[]} facts
   * @param {number} valueColumn
   * @param {ValueStyle} style
   * @param {string} lang
   * @returns {SampleSource | null}
   */
  function verifiedSource(model, facts, valueColumn, style, lang) {
    /** @type {SampleSource[]} */
    const sources = [];
    const wins = facts.find((f) => f.label?.wins);
    const losses = facts.find((f) => f.label?.losses);
    if (wins && losses) sources.push({ kind: 'winsLosses', wins: wins.index, losses: losses.index });
    for (const { index } of facts) sources.push({ kind: 'record', index });

    const rows = model.rows.slice(0, CLASSIFY_SAMPLE_ROWS);
    for (const source of sources) {
      let matches = 0;
      let misses = 0;
      for (const row of rows) {
        const sample = readSample(row, source, lang);
        const token = readValue(row[valueColumn], style, lang);
        if (!sample?.record || !token) continue;
        if (gamesConfirmedBy(sample.record, token, style) !== null) matches++;
        else misses++;
      }
      if (matches >= MIN_ROWS && matches >= (matches + misses) * 0.8) return source;
    }
    return null;
  }

  /**
   * Which columns hold win rates, which game count goes with each, and how sure we are.
   * @param {TableModel} model
   * @param {string} lang
   * @returns {ColumnPair[]}
   */
  function chooseColumns(model, lang) {
    const facts = columnFacts(model, lang).filter((f) => !model.loose || holdsOneNumber(model, f.index, lang));
    // "#" and "n" can be a rank or an id, so those must also look like counts.
    const sampleColumns = facts.filter(
      (f) => f.label && f.label.sample > 0 && f.countShare >= MIN_PARSED_SHARE && (f.label.sample === 1 || !isRankColumn(model, f.index, lang))
    );
    const strongest = Math.max(0, ...sampleColumns.map((f) => f.label?.sample ?? 0));
    const gameColumns = sampleColumns.filter((f) => f.label?.sample === strongest);
    const winRates = facts
      .filter((f) => f.label && f.label.winRate > 0 && !f.label.change && f.deltaShare === 0 && !headerForbidsWinRate(f) && styleOf(f))
      .map((f) => f.index);
    /** Found when first needed: reading phrases in every cell takes time. @type {number[] | null} */
    let phrases = null;

    /** @type {ColumnPair[]} */
    const pairs = [];
    for (const value of facts) {
      const style = styleOf(value);
      if (!style || headerForbidsWinRate(value)) continue;
      // "Pick / Win" over "12.1% / 51.8%": nothing says which one is the win rate.
      if (value.pairShare >= 0.5) continue;
      const strength = value.label?.winRate ?? 0;
      const meaning = value.label?.change ? 'change' : 'winRate';
      const styleScore = style === 'percent' ? 1 : 0.95;

      if (strength > 0) {
        const partner = partnerColumn(value.index, gameColumns.map((f) => f.index), winRates, model.labels);
        const column = gameColumns.find((f) => f.index === partner);
        // "Count" may count something else (decks, players); wins and losses that match are better proof.
        const verified = column?.label && column.label.sample < 1 && meaning === 'winRate' ? verifiedSource(model, facts, value.index, style, lang) : null;
        if (column?.label && !verified) {
          const keywordScore = 0.5 + 0.25 * strength + 0.25 * column.label.sample;
          const dataScore = Math.min(value.percentShare + value.deltaShare + value.bareShare, column.countShare) >= 0.9 ? 1 : 0.9;
          pairs.push({
            valueColumn: value.index,
            style,
            meaning,
            sample: { kind: 'column', index: column.index },
            confidence: keywordScore * dataScore * styleScore,
          });
          continue;
        }
        if (!verified) phrases ??= phraseColumns(model, facts, lang);
        const phrase = verified ? null : partnerColumn(value.index, phrases ?? [], winRates, model.labels);
        // The value's own cell can hold both: "52.1% (1,024 games)".
        const phraseColumn = phrases?.includes(value.index) ? value.index : phrase;
        if (!verified && phraseColumn !== null) {
          pairs.push({ valueColumn: value.index, style, meaning, sample: { kind: 'phrase', index: phraseColumn }, confidence: (0.7 + 0.25 * strength) * styleScore });
          continue;
        }
      }
      // A header may also say "%" or "PCT" only; wins and losses that match prove it's a win rate.
      if (meaning === 'winRate' && value.deltaShare === 0) {
        const verified = verifiedSource(model, facts, value.index, style, lang);
        if (verified) pairs.push({ valueColumn: value.index, style, meaning, sample: verified, confidence: VERIFIED_CONFIDENCE });
      }
    }
    if (pairs.length > 0 || model.rows.length < MIN_ROWS_WITHOUT_HEADER) return pairs;

    // Without headers: every value between 20% and 80% looks like a win rate, and a
    // column of whole numbers ≥ 10 looks like a game count. A column that does have
    // a header is what it says it is ("First Blood %"), so it is never guessed.
    const likelyValues = facts.filter((f) => f.midPercentShare === 1 && !f.label);
    const likelySamples = facts.filter(
      (f) => f.bigCountShare === 1 && f.percentShare === 0 && !f.label?.noise && !f.label?.excluded && !isRankColumn(model, f.index, lang)
    );
    const unambiguous = likelyValues.length === 1 && likelySamples.length === 1;
    for (const value of likelyValues) {
      const sample = partnerColumn(value.index, likelySamples.map((f) => f.index), likelyValues.map((f) => f.index), model.labels);
      if (sample === null || value.pairShare >= 0.5) continue;
      pairs.push({
        valueColumn: value.index,
        style: 'percent',
        meaning: 'unknown',
        sample: { kind: 'column', index: sample },
        confidence: unambiguous ? HEADERLESS_CONFIDENCE : AMBIGUOUS_HEADERLESS_CONFIDENCE,
      });
    }
    return pairs;
  }

  // ---------------------------------------------------------------- reading cells

  /**
   * @param {Element | null | undefined} cell
   * @param {ValueStyle} style
   * @param {string} lang
   * @returns {NumberToken | null}
   */
  function readValue(cell, style, lang) {
    if (!cell) return null;
    const { parse, text } = MarginOverlay;
    const cellText = text.textOf(cell);
    if (style === 'percent') return parse.parsePercent(cellText);
    // Sites drop the decimals of a round number, so "50" can stand between "52.4" and "49.1".
    const [token] = parse.findNumbers(cellText, { lang });
    if (!token || token.approximate || token.kind === 'percent' || token.kind === 'delta') return null;
    return Math.abs(token.value) <= (style === 'fraction' ? 1 : 100) ? token : null;
  }

  /**
   * @typedef {object} RowSample
   * @property {number} n
   * @property {boolean} approximate
   * @property {Element} element
   * @property {import('../parse.js').GameRecord | null} record  Known when the count comes from wins and losses.
   */

  /**
   * @param {GridRow} row
   * @param {SampleSource} source
   * @param {string} lang
   * @returns {RowSample | null}
   */
  function readSample(row, source, lang) {
    const { parse, text, proximity } = MarginOverlay;
    const element = row[source.kind === 'winsLosses' ? source.wins : source.index];
    if (!element) return null;
    const cellText = text.textOf(element);
    if (source.kind === 'winsLosses') {
      const lossCell = row[source.losses];
      const wins = parse.parseCount(cellText, { lang });
      const losses = lossCell && parse.parseCount(text.textOf(lossCell), { lang });
      if (!wins || !losses) return null;
      const record = { wins: wins.value, losses: losses.value, ties: 0 };
      return { n: wins.value + losses.value, approximate: wins.approximate || losses.approximate, element, record };
    }
    if (source.kind === 'record') {
      const record = parse.parseRecord(cellText, { lang }) ?? parse.parseScore(cellText, { lang });
      return record && { n: record.wins + record.losses + record.ties, approximate: false, element, record };
    }
    const count = source.kind === 'phrase' ? proximity.findSampleCount(cellText, lang) : parse.parseOnlyCount(cellText, { lang });
    return count && { n: count.value, approximate: count.approximate, element, record: null };
  }

  /**
   * The number of games behind a record, if its wins give exactly the shown
   * value (allowing for rounding). Some sites count ties, some leave them out.
   * @param {import('../parse.js').GameRecord} record
   * @param {NumberToken} token
   * @param {ValueStyle} [style]
   * @returns {number | null}
   */
  function gamesConfirmedBy(record, token, style = 'percent') {
    const { wins, losses, ties } = record;
    for (const games of [wins + losses + ties, wins + losses]) {
      const share = (wins / Math.max(1, games)) * (style === 'fraction' ? 1 : 100);
      if (games >= 1 && Math.abs(share - token.value) <= 0.51 * 10 ** -token.decimals) return games;
    }
    return null;
  }

  // ---------------------------------------------------------------- pairs

  /**
   * The metric automatically detected win rates get.
   * @param {Settings} settings
   * @param {Scale} [scale]
   * @returns {Metric}
   */
  function winRateMetric(settings, scale = 'percent') {
    return { name: 'Win rate', valueType: 'rate', reference: settings.winRateReference / 100, scale };
  }

  /**
   * The metric automatically detected win-rate changes ("+2.1%") get.
   * @type {Readonly<Metric>}
   */
  const WIN_RATE_CHANGE_METRIC = Object.freeze({ name: 'Win rate \u0394', valueType: 'change', reference: 0, scale: 'percent' });

  /**
   * The metric for a column of percentages nobody labelled. The margin holds
   * for any share, but only a win rate has a reason to be compared with 50%.
   * @type {Readonly<Metric>}
   */
  const UNKNOWN_RATE_METRIC = Object.freeze({ name: 'Rate', valueType: 'rate', reference: null, scale: 'percent' });

  /**
   * The built-in metric for a number found next to a win-rate label.
   * @param {NumberToken} token
   * @param {Settings} settings
   * @param {{ meaning?: ColumnPair['meaning'], style?: ValueStyle }} [context]
   * @returns {Metric | null}  null for values that are neither a win rate nor a plausible change.
   */
  function metricForToken(token, settings, { meaning = 'winRate', style = 'percent' } = {}) {
    if (token.signed || meaning === 'change') return Math.abs(token.value) <= MAX_DELTA ? { ...WIN_RATE_CHANGE_METRIC } : null;
    if (token.value > (style === 'fraction' ? 1 : 100)) return null;
    if (meaning === 'unknown') return { ...UNKNOWN_RATE_METRIC };
    return winRateMetric(settings, style === 'fraction' ? 'fraction' : 'percent');
  }

  /**
   * Win rate + game count pairs in all tables inside the scope.
   * @param {Element} scope
   * @param {{ settings: Settings }} options
   * @returns {Candidate[]}
   */
  function findCandidates(scope, options) {
    const { text, noise } = MarginOverlay;
    /** @type {Candidate[]} */
    const candidates = [];

    for (const model of findTableModels(scope)) {
      const lang = text.langOf(model.container);
      for (const { valueColumn, sample, style, meaning, confidence } of chooseColumns(model, lang)) {
        const columnLabel = model.labels?.[valueColumn]?.text ?? '';
        for (const row of model.rows) {
          const valueCell = row[valueColumn];
          if (!valueCell || noise.isExcludedElement(valueCell)) continue;
          if (noise.mentionsNoise(text.textOf(valueCell), columnLabel)) continue;
          const token = readValue(valueCell, style, lang);
          const metric = token && metricForToken(token, options.settings, { meaning, style });
          const count = readSample(row, sample, lang);
          if (!token || !metric || !count) continue;
          if (sample.kind === 'column' && count.element === valueCell) continue;
          const n = count.record ? gamesConfirmedBy(count.record, token, style) : count.n;
          if (n === null) continue;

          const position = text.positionOf(valueCell, token.start, token.end);
          const valueElement = position && text.containingElement(position);
          if (!position || !valueElement) continue;

          candidates.push({
            strategy: 'table',
            valueElement,
            position,
            token,
            n,
            nApproximate: count.approximate,
            sampleElement: count.element,
            container: model.container,
            metric,
            confidence,
            lang,
          });
        }
      }
    }
    return candidates;
  }

  const api = { findCandidates, findTableModels, chooseColumns, columnLabelOf, metricForToken, gamesConfirmedBy };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.tables = api;
  }
})(globalThis);
