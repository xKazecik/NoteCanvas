import {
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_SIZE,
  getFontString,
} from "@excalidraw/common";

import { CELL_LINE_HEIGHT } from "./renderTable";
import {
  TABLE_DEFAULTS,
  emptyCell,
  getCell,
  getCellBox,
  resolveCellStyle,
  tableColumnCount,
  tableHeight,
  tableRowCount,
  tableWidth,
} from "./table";

import { normalizeRange } from "./tableOps";
import { getLineHeightInPx, getRawTextWidth } from "./textMeasurements";
import { wrapText } from "./textWrapping";

import type { TablePatch } from "./tableOps";
import type { CellPosition } from "./table";
import type { ExcalidrawTableElement, TableCell } from "./types";

/** An inclusive rectangle of grid slots. */
export type CellRange = {
  top: number;
  left: number;
  bottom: number;
  right: number;
};

const inRange = (range: CellRange, row: number, col: number) =>
  row >= range.top &&
  row <= range.bottom &&
  col >= range.left &&
  col <= range.right;

/** A picked range plus any single cells added to it with Ctrl+click. */
export type CellPick = {
  anchor: CellPosition;
  focus: CellPosition;
  extra?: readonly CellPosition[];
};

/**
 * Ctrl+click on a cell: add it to the pick, or take it out again if it was
 * already added. A cell inside the main range can only be taken out when that
 * range is the lone cell, in which case the next added cell takes its place.
 */
export const toggleCellInPick = (
  element: ExcalidrawTableElement,
  pick: CellPick,
  cell: CellPosition,
): CellPick => {
  const extra = pick.extra ?? [];
  const same = (other: CellPosition) =>
    other.row === cell.row && other.col === cell.col;

  if (extra.some(same)) {
    return { ...pick, extra: extra.filter((other) => !same(other)) };
  }
  const main = normalizeRange(element, pick.anchor, pick.focus);
  if (!inRange(main, cell.row, cell.col)) {
    return { ...pick, extra: [...extra, cell] };
  }
  const isLoneCell = main.top === main.bottom && main.left === main.right;
  if (isLoneCell && extra.length) {
    return { anchor: extra[0], focus: extra[0], extra: extra.slice(1) };
  }
  return pick;
};

/**
 * Parse tab-separated text the way spreadsheets put it on the clipboard: rows
 * split on newlines, cells on tabs, and a cell wrapped in double quotes may
 * contain either (with `""` standing for a literal quote).
 */
export const parseTSV = (text: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  const source = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"' && cell === "") {
      quoted = true;
    } else if (char === "\t") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  row.push(cell);
  rows.push(row);
  return rows;
};

const quoteTSV = (text: string) =>
  /[\t\n"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;

/** The text of a range as TSV, so it pastes into a spreadsheet as cells. */
export const rangeToTSV = (
  element: ExcalidrawTableElement,
  range: CellRange,
): string => {
  const lines: string[] = [];
  for (let row = range.top; row <= range.bottom; row++) {
    const values: string[] = [];
    for (let col = range.left; col <= range.right; col++) {
      values.push(quoteTSV(getCell(element, row, col)?.text ?? ""));
    }
    lines.push(values.join("\t"));
  }
  return lines.join("\n");
};

/** Empty the text of every cell in a range, keeping its formatting. */
export const clearCells = (
  element: ExcalidrawTableElement,
  range: CellRange,
): Pick<ExcalidrawTableElement, "cells"> => ({
  cells: element.cells.map((cells, row) =>
    cells.map((cell, col) =>
      inRange(range, row, col) && cell.text ? { ...cell, text: "" } : cell,
    ),
  ),
});

/**
 * Write a block of values into the grid starting at `at`, adding rows and
 * columns when the block runs past the edge. Values that land on a slot hidden
 * by a merge are dropped, since that slot has no text of its own.
 */
export const fillCells = (
  element: ExcalidrawTableElement,
  at: CellPosition,
  values: readonly (readonly string[])[],
): TablePatch => {
  const blockCols = Math.max(0, ...values.map((line) => line.length));
  const rows = Math.max(tableRowCount(element), at.row + values.length);
  const cols = Math.max(tableColumnCount(element), at.col + blockCols);

  const colWidths = [...element.colWidths];
  while (colWidths.length < cols) {
    colWidths.push(colWidths[colWidths.length - 1] ?? TABLE_DEFAULTS.colWidth);
  }
  const rowHeights = [...element.rowHeights];
  while (rowHeights.length < rows) {
    rowHeights.push(
      rowHeights[rowHeights.length - 1] ?? TABLE_DEFAULTS.rowHeight,
    );
  }

  const cells: TableCell[][] = Array.from({ length: rows }, (_, row) =>
    Array.from({ length: cols }, (__, col) => {
      const cell = element.cells[row]?.[col];
      return cell ? { ...cell } : emptyCell();
    }),
  );

  values.forEach((line, r) =>
    line.forEach((text, c) => {
      const cell = cells[at.row + r][at.col + c];
      if (!cell.spannedBy) {
        cell.text = text;
      }
    }),
  );

  return {
    colWidths,
    rowHeights,
    cells,
    width: tableWidth(colWidths),
    height: tableHeight(rowHeights),
  };
};

const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

/**
 * Reorder the body rows by the text in one column. The header row stays on
 * top, empty cells sink to the bottom whichever way the sort runs, and each
 * row keeps its own height. Merges in the body store row indices that a
 * reorder would invalidate, so that case is refused rather than mangled.
 */
export const sortRowsByColumn = (
  element: ExcalidrawTableElement,
  col: number,
  direction: "asc" | "desc",
): Pick<ExcalidrawTableElement, "cells" | "rowHeights"> | null => {
  const first = element.headerRow ? 1 : 0;
  const body = element.cells.slice(first);
  if (
    body.length < 2 ||
    body.some((cells) =>
      cells.some(
        (cell) =>
          cell.spannedBy ||
          (cell.rowSpan ?? 1) > 1 ||
          (cell.colSpan ?? 1) > 1,
      ),
    )
  ) {
    return null;
  }

  const order = body
    .map((cells, index) => ({ cells, index }))
    .sort((a, b) => {
      const textA = a.cells[col]?.text.trim() ?? "";
      const textB = b.cells[col]?.text.trim() ?? "";
      if (!textA || !textB) {
        return (textA ? 0 : 1) - (textB ? 0 : 1) || a.index - b.index;
      }
      const result = collator.compare(textA, textB);
      return (direction === "asc" ? result : -result) || a.index - b.index;
    });

  return {
    cells: [...element.cells.slice(0, first), ...order.map((row) => row.cells)],
    rowHeights: [
      ...element.rowHeights.slice(0, first),
      ...order.map((row) => element.rowHeights[row.index + first]),
    ],
  };
};

/** Widest a column is sized to fit its text before the text wraps instead. */
const IMPORT_MAX_COL_WIDTH = 320;
const IMPORT_MIN_COL_WIDTH = 60;

/**
 * The tracks and cells for a table holding `rows`, as when importing a
 * spreadsheet: each column is as wide as its longest cell up to a limit, past
 * which text wraps and the row grows taller instead. Short rows are padded so
 * the grid is rectangular.
 */
export const tableFromRows = (
  rows: readonly (readonly string[])[],
): Pick<ExcalidrawTableElement, "colWidths" | "rowHeights" | "cells"> => {
  const cols = Math.max(1, ...rows.map((row) => row.length));
  const grid = (rows.length ? rows : [[]]).map((row) =>
    Array.from({ length: cols }, (_, col) => row[col] ?? ""),
  );

  const font = getFontString({
    fontSize: DEFAULT_FONT_SIZE,
    fontFamily: DEFAULT_FONT_FAMILY,
  });
  const padding = TABLE_DEFAULTS.cellPadding * 2;
  // a header row is drawn bold, which runs a little wider than measured
  const slack = 1.1;

  const colWidths = Array.from({ length: cols }, (_, col) => {
    const widest = Math.max(
      0,
      ...grid.map((row) =>
        row[col] ? getRawTextWidth(row[col], font) : 0,
      ),
    );
    return Math.round(
      Math.min(
        IMPORT_MAX_COL_WIDTH,
        Math.max(IMPORT_MIN_COL_WIDTH, widest * slack + padding),
      ),
    );
  });

  const lineHeight = getLineHeightInPx(DEFAULT_FONT_SIZE, CELL_LINE_HEIGHT);
  const rowHeights = grid.map((row) => {
    const lines = Math.max(
      1,
      ...row.map((text, col) =>
        text
          ? wrapText(text, font, colWidths[col] - padding, false).split("\n")
              .length
          : 1,
      ),
    );
    return Math.max(
      TABLE_DEFAULTS.rowHeight,
      Math.ceil(lines * lineHeight + padding),
    );
  });

  return {
    colWidths,
    rowHeights,
    cells: grid.map((row) => row.map((text) => ({ text }))),
  };
};

/**
 * Taller rows wherever a cell's wrapped text no longer fits, so text is never
 * clipped by its own cell. Rows are only ever grown: a height the user chose
 * is kept. Returns null when every row already fits.
 */
export const growRowsToFitText = (
  element: ExcalidrawTableElement,
): Pick<ExcalidrawTableElement, "rowHeights" | "height"> | null => {
  const padding = TABLE_DEFAULTS.cellPadding * 2;
  let grew = false;

  const rowHeights = element.rowHeights.map((height, row) => {
    let needed = height;
    (element.cells[row] ?? []).forEach((cell, col) => {
      // a cell merged down several rows has those rows' combined height
      if (!cell.text || cell.spannedBy || (cell.rowSpan ?? 1) > 1) {
        return;
      }
      const box = getCellBox(element, row, col);
      if (!box) {
        return;
      }
      // only the font matters here, so the colours are left blank
      const style = resolveCellStyle(element, row, col, {
        headerColor: "",
        bandingColor: "",
      });
      const font = getFontString({
        fontSize: style.fontSize,
        fontFamily: style.fontFamily,
      });
      const lines = wrapText(
        cell.text,
        font,
        Math.max(0, box.width - padding),
        false,
      ).split("\n").length;
      needed = Math.max(
        needed,
        Math.ceil(
          lines * getLineHeightInPx(style.fontSize, CELL_LINE_HEIGHT) + padding,
        ),
      );
    });
    grew ||= needed > height;
    return needed;
  });

  return grew ? { rowHeights, height: tableHeight(rowHeights) } : null;
};
