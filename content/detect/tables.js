// @ts-check
/**
 * The table strategy: finds win rate + game count columns in tables.
 *
 * Three kinds of table are understood:
 * - real <table> elements,
 * - ARIA grids (role=table/grid/treegrid with role=row and cell roles),
 * - "pseudo-tables": a container with ≥ 3 sibling rows that share a tag, a
 *   stable class signature and a child count, which is what most stats sites build.
 *
 * Columns are recognised by their header (keywords in shared/keywords.js). Without
 * usable headers, they are inferred from the values, with lower confidence.
 */

/**
 * @typedef {(Element | null)[]} GridRow  Cells by column index; null where a row has no cell for that column.
 */

/**
 * @typedef {object} TableModel
 * @property {Element} container
 * @property {string[] | null} labels  Header label per column, or null if the table has no header row.
 * @property {GridRow[]} rows  Body rows.
 */

/**
 * @typedef {object} ColumnPair
 * @property {number} valueColumn
 * @property {number} sampleColumn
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

  const ARIA_TABLE = '[role="table"], [role="grid"], [role="treegrid"]';
  const ARIA_CELL = '[role="cell"], [role="gridcell"], [role="columnheader"], [role="rowheader"]';

  // ---------------------------------------------------------------- reading tables

  /**
   * Places cells by column, repeating a cell that spans several columns.
   * @param {Iterable<Element>} cells
   * @returns {GridRow}
   */
  function toGridRow(cells) {
    /** @type {GridRow} */
    const row = [];
    for (const cell of cells) {
      const span = Math.min(20, Math.max(1, Number(cell.getAttribute('colspan')) || 1));
      for (let i = 0; i < span; i++) row.push(cell);
    }
    return row;
  }

  /**
   * One label per column, joining stacked header rows ("Blue side" over "Win rate").
   * @param {GridRow[]} headerRows
   * @returns {string[] | null}
   */
  function labelsOf(headerRows) {
    if (headerRows.length === 0) return null;
    const width = Math.max(...headerRows.map((row) => row.length));
    /** @type {string[]} */
    const labels = [];
    for (let column = 0; column < width; column++) {
      labels.push(
        headerRows
          .map((row) => row[column])
          .filter((cell) => cell !== null && cell !== undefined)
          .map((cell) => MarginOverlay.text.labelOf(/** @type {Element} */ (cell)))
          .join(' ')
      );
    }
    return labels;
  }

  /**
   * @param {HTMLTableElement} table
   * @returns {TableModel}
   */
  function htmlTableModel(table) {
    /** @type {GridRow[]} */
    const headerRows = [];
    /** @type {GridRow[]} */
    const bodyRows = [];
    for (const row of table.rows) {
      const cells = [...row.cells];
      const inHead = row.parentElement?.tagName === 'THEAD';
      const allHeaderCells = cells.length > 0 && cells.every((cell) => cell.tagName === 'TH');
      // Header rows are in <thead>, or are leading rows made only of <th>.
      if (inHead || (bodyRows.length === 0 && allHeaderCells)) headerRows.push(toGridRow(cells));
      else if (cells.some((cell) => cell.tagName === 'TD')) bodyRows.push(toGridRow(cells));
    }
    return { container: table, labels: labelsOf(headerRows), rows: bodyRows };
  }

  /**
   * @param {Element} grid  An element with role=table, grid or treegrid.
   * @returns {TableModel}
   */
  function ariaGridModel(grid) {
    /** @type {GridRow[]} */
    const headerRows = [];
    /** @type {GridRow[]} */
    const bodyRows = [];
    for (const row of grid.querySelectorAll('[role="row"]')) {
      if (row.closest(ARIA_TABLE) !== grid) continue; // a row of a nested grid
      const cells = [...row.querySelectorAll(ARIA_CELL)].filter((cell) => cell.closest('[role="row"]') === row);
      if (cells.some((cell) => cell.getAttribute('role') === 'columnheader')) headerRows.push(toGridRow(cells));
      else bodyRows.push(toGridRow(cells));
    }
    return { container: grid, labels: labelsOf(headerRows), rows: bodyRows };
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
   * A header row names at least one column we know and holds no percentages.
   * @param {Element} row
   * @returns {boolean}
   */
  function isHeaderRow(row) {
    const cells = [...row.children];
    const namesAColumn = cells.some((cell) => {
      const label = MarginOverlay.keywords.classifyLabel(MarginOverlay.text.labelOf(cell));
      return label.winRate > 0 || label.sample > 0;
    });
    return namesAColumn && !cells.some((cell) => MarginOverlay.parse.parsePercent(MarginOverlay.text.textOf(cell)));
  }

  /**
   * Finds the header of a pseudo-table: its first row, a sibling just before the
   * rows, or the last row of a separate header container just before the row container.
   * @param {Element[]} rows
   * @returns {{ header: Element | null, bodyRows: Element[] }}
   */
  function findPseudoHeader(rows) {
    const [first] = rows;
    if (isHeaderRow(first)) return { header: first, bodyRows: rows.slice(1) };

    const width = first.childElementCount;
    /** @type {Element[]} */
    const candidates = [];
    for (let sibling = first.previousElementSibling, i = 0; sibling && i < 3; sibling = sibling.previousElementSibling, i++) {
      candidates.push(sibling);
    }
    const containerBefore = first.parentElement?.previousElementSibling;
    if (containerBefore) candidates.push(containerBefore, ...[...containerBefore.children].reverse());

    const header = candidates.find((candidate) => candidate.childElementCount === width && isHeaderRow(candidate)) ?? null;
    return { header, bodyRows: rows };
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
      if (rows.length < MIN_ROWS) continue;
      const { header, bodyRows } = findPseudoHeader(rows);
      models.push({
        container,
        labels: header ? labelsOf([toGridRow(header.children)]) : null,
        rows: bodyRows.map((row) => toGridRow(row.children)),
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

  // ---------------------------------------------------------------- recognising columns

  /**
   * @typedef {object} ColumnFacts
   * @property {number} index
   * @property {import('../../shared/keywords.js').LabelClass | null} label
   * @property {number} percentShare  Rows holding an unsigned percentage between 0 and 100.
   * @property {number} midPercentShare  Rows holding a percentage between 20 and 80 (win-rate territory).
   * @property {number} countShare  Rows holding a whole count ≥ 1 and no percentage.
   * @property {number} bigCountShare  Rows holding a count ≥ 10.
   * @property {number} deltaShare  Rows holding a signed percentage within ±30 ("+2.1%").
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
      let rowsWithCell = 0;
      let percents = 0;
      let midPercents = 0;
      let counts = 0;
      let bigCounts = 0;
      let deltas = 0;
      for (const row of sample) {
        const cell = row[index];
        if (!cell) continue;
        rowsWithCell++;
        const cellText = text.textOf(cell);
        const percent = parse.parsePercent(cellText);
        if (percent && percent.kind === 'percent' && percent.value <= 100) {
          percents++;
          if (percent.value >= 20 && percent.value <= 80) midPercents++;
          continue;
        }
        if (percent && percent.kind === 'delta' && Math.abs(percent.value) <= MAX_DELTA) {
          deltas++;
          continue;
        }
        const count = parse.parseCount(cellText, { lang });
        if (count && count.value >= 1) {
          counts++;
          if (count.value >= 10) bigCounts++;
        }
      }
      const share = (/** @type {number} */ x) => (rowsWithCell ? x / rowsWithCell : 0);
      const labelText = model.labels?.[index];
      facts.push({
        index,
        label: labelText ? keywords.classifyLabel(labelText) : null,
        percentShare: share(percents),
        midPercentShare: share(midPercents),
        countShare: share(counts),
        bigCountShare: share(bigCounts),
        deltaShare: share(deltas),
      });
    }
    return facts;
  }

  /**
   * @param {ColumnFacts} facts
   * @returns {boolean}  The column's own header rules it out as a win rate (pick rate, battery, …).
   */
  function headerForbidsWinRate(facts) {
    return Boolean(facts.label && (facts.label.excluded || facts.label.noise));
  }

  /**
   * @param {ColumnFacts[]} candidates
   * @param {number} valueColumn
   * @param {(facts: ColumnFacts) => number} strengthOf
   * @returns {ColumnFacts | null}  The strongest sample column, the nearest one on ties.
   */
  function bestSampleColumn(candidates, valueColumn, strengthOf) {
    let best = null;
    for (const facts of candidates) {
      if (facts.index === valueColumn) continue;
      if (
        !best ||
        strengthOf(facts) > strengthOf(best) ||
        (strengthOf(facts) === strengthOf(best) && Math.abs(facts.index - valueColumn) < Math.abs(best.index - valueColumn))
      ) {
        best = facts;
      }
    }
    return best;
  }

  /**
   * Which columns hold win rates, which game count goes with each, and how sure we are.
   * @param {TableModel} model
   * @param {string} lang
   * @returns {ColumnPair[]}
   */
  function chooseColumns(model, lang) {
    const facts = columnFacts(model, lang);

    // With headers: a win-rate label over percentages (or over changes like "+2.1%"),
    // and a sample label over counts.
    const valueColumns = facts.filter(
      (f) => f.label && f.label.winRate > 0 && !headerForbidsWinRate(f) && f.percentShare + f.deltaShare >= MIN_PARSED_SHARE
    );
    const sampleColumns = facts.filter((f) => f.label && f.label.sample > 0 && f.countShare >= MIN_PARSED_SHARE);
    /** @type {ColumnPair[]} */
    const pairs = [];
    for (const value of valueColumns) {
      const sample = bestSampleColumn(sampleColumns, value.index, (f) => f.label?.sample ?? 0);
      if (!sample || !value.label || !sample.label) continue;
      const keywordScore = 0.5 + 0.25 * value.label.winRate + 0.25 * sample.label.sample;
      const dataScore = Math.min(value.percentShare + value.deltaShare, sample.countShare) >= 0.9 ? 1 : 0.9;
      pairs.push({ valueColumn: value.index, sampleColumn: sample.index, confidence: keywordScore * dataScore });
    }
    if (pairs.length > 0 || model.rows.length < MIN_ROWS_WITHOUT_HEADER) return pairs;

    // Without usable headers: every value between 20% and 80% looks like a win rate,
    // and a column of whole numbers ≥ 10 looks like a game count.
    const likelyValues = facts.filter((f) => f.midPercentShare === 1 && !headerForbidsWinRate(f));
    const likelySamples = facts.filter((f) => f.bigCountShare === 1 && f.percentShare === 0 && !(f.label?.noise ?? false));
    const unambiguous = likelyValues.length === 1 && likelySamples.length === 1;
    for (const value of likelyValues) {
      const sample = bestSampleColumn(likelySamples, value.index, () => 1);
      if (!sample) continue;
      pairs.push({
        valueColumn: value.index,
        sampleColumn: sample.index,
        confidence: unambiguous ? HEADERLESS_CONFIDENCE : AMBIGUOUS_HEADERLESS_CONFIDENCE,
      });
    }
    return pairs;
  }

  // ---------------------------------------------------------------- pairs

  /**
   * The metric automatically detected win rates get.
   * @param {Settings} settings
   * @returns {Metric}
   */
  function winRateMetric(settings) {
    return { name: 'Win rate', valueType: 'rate', reference: settings.winRateReference / 100, scale: 'percent' };
  }

  /**
   * The metric automatically detected win-rate changes ("+2.1%") get.
   * @type {Readonly<Metric>}
   */
  const WIN_RATE_CHANGE_METRIC = Object.freeze({ name: 'Win rate \u0394', valueType: 'change', reference: 0, scale: 'percent' });

  /**
   * The built-in metric for a percentage found next to a win-rate label.
   * @param {NumberToken} token
   * @param {Settings} settings
   * @returns {Metric | null}  null for values that are neither a win rate nor a plausible change.
   */
  function metricForToken(token, settings) {
    if (token.kind === 'percent' && token.value <= 100) return winRateMetric(settings);
    if (token.kind === 'delta' && Math.abs(token.value) <= MAX_DELTA) return { ...WIN_RATE_CHANGE_METRIC };
    return null;
  }

  /**
   * Win rate + game count pairs in all tables inside the scope.
   * @param {Element} scope
   * @param {{ settings: Settings }} options
   * @returns {Candidate[]}
   */
  function findCandidates(scope, options) {
    const { parse, text, noise } = MarginOverlay;
    /** @type {Candidate[]} */
    const candidates = [];

    for (const model of findTableModels(scope)) {
      const lang = text.langOf(model.container);
      for (const { valueColumn, sampleColumn, confidence } of chooseColumns(model, lang)) {
        const columnLabel = model.labels?.[valueColumn] ?? '';
        for (const row of model.rows) {
          const valueCell = row[valueColumn];
          const sampleCell = row[sampleColumn];
          if (!valueCell || !sampleCell || valueCell === sampleCell) continue;
          if (noise.isExcludedElement(valueCell)) continue;

          const valueText = text.textOf(valueCell);
          if (noise.mentionsNoise(valueText, columnLabel)) continue;
          const token = parse.parsePercent(valueText);
          const metric = token && metricForToken(token, options.settings);
          if (!token || !metric) continue;
          const count = parse.parseCount(text.textOf(sampleCell), { lang });
          if (!count) continue;

          const position = text.positionOf(valueCell, token.start, token.end);
          const valueElement = position && text.containingElement(position);
          if (!position || !valueElement) continue;

          candidates.push({
            strategy: 'table',
            valueElement,
            position,
            token,
            n: count.value,
            nApproximate: count.approximate,
            sampleElement: sampleCell,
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

  const api = { findCandidates, findTableModels, chooseColumns, metricForToken };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = /** @type {any} */ (root);
    g.MarginOverlay = g.MarginOverlay || {};
    g.MarginOverlay.tables = api;
  }
})(globalThis);
