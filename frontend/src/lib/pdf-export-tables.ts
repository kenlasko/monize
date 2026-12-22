/**
 * Table rendering utility for PDF export.
 * Uses jspdf-autotable to render professional financial tables in PDFs.
 */

import type jsPDF from 'jspdf';
import type { CellDef, RowInput } from 'jspdf-autotable';
import autoTable from 'jspdf-autotable';
import { PDF_FONT } from './pdf-fonts';

export interface PdfTableOptions {
  startY?: number;
  fontSize?: number;
  showTotalRow?: boolean;
  totalRow?: (string | number)[];
  /**
   * A matrix: the first column names the row and every other one is a figure.
   * Figures align right and never wrap, the type shrinks as columns are added,
   * and the columns that still do not fit continue on further pages with the
   * name column repeated.
   */
  matrix?: boolean;
}

export type CellValue = string | number | null | undefined | {
  text: string;
  bgColor?: [number, number, number];
  textColor?: [number, number, number];
  bold?: boolean;
  /** Steps the text sits in from the cell's left edge. */
  indent?: number;
};

const CELL_PADDING = 3;
const MATRIX_CELL_PADDING = 1.2;
const MATRIX_NAME_WIDTH = 42;
const INDENT_STEP = 3;

/** Seven months and their total fit A4 landscape at 8pt; a year needs 6pt. */
const matrixFontSize = (columnCount: number): number => (columnCount > 10 ? 6 : 8);

/**
 * Adds a formatted table to a jsPDF document.
 * Returns the Y position after the table for subsequent content.
 */
export function addTableToPdf(
  doc: jsPDF,
  headers: string[],
  rows: CellValue[][],
  options: PdfTableOptions = {},
): number {
  const { startY = 60, showTotalRow = false, totalRow, matrix = false } = options;
  const fontSize = options.fontSize ?? (matrix ? matrixFontSize(headers.length) : 9);
  const cellPadding = matrix ? MATRIX_CELL_PADDING : CELL_PADDING;
  const halignOf = (colIndex: number) =>
    (matrix ? colIndex > 0 : isNumericHeader(headers[colIndex])) ? 'right' as const : 'left' as const;

  const headerRow: CellDef[] = headers.map((h, colIndex) => ({
    content: h,
    styles: {
      fillColor: [30, 58, 95] as [number, number, number],
      textColor: [255, 255, 255] as [number, number, number],
      fontStyle: 'bold' as const,
      halign: halignOf(colIndex),
    },
  }));

  const bodyRows: RowInput[] = rows.map((row) =>
    row.map((cell, colIndex) => {
      const isObj = cell != null && typeof cell === 'object' && 'text' in cell;
      const content = isObj ? cell.text : (cell != null ? cell : '');
      const styles: Record<string, unknown> = {
        halign: halignOf(colIndex),
      };
      if (isObj && cell.bgColor) {
        styles.fillColor = cell.bgColor;
      }
      if (isObj && cell.textColor) {
        styles.textColor = cell.textColor;
      }
      if (isObj && cell.bold) {
        styles.fontStyle = 'bold';
      }
      if (isObj && cell.indent) {
        styles.cellPadding = {
          top: cellPadding,
          right: cellPadding,
          bottom: cellPadding,
          left: cellPadding + cell.indent * INDENT_STEP,
        };
      }
      return { content, styles };
    }),
  );

  if (showTotalRow && totalRow) {
    const totalRowCells: CellDef[] = totalRow.map((cell, colIndex) => ({
      content: cell != null ? cell : '',
      styles: {
        fontStyle: 'bold' as const,
        halign: halignOf(colIndex),
        fillColor: [240, 240, 240] as [number, number, number],
      },
    }));
    bodyRows.push(totalRowCells);
  }

  autoTable(doc, {
    head: [headerRow],
    body: bodyRows,
    startY,
    theme: 'grid',
    styles: {
      // Match the embedded UTF-8 font used by the rest of the report so tables
      // render Polish/diacritics correctly and look consistent with the
      // headers and summary cards (which use the same font).
      font: PDF_FONT,
      fontSize,
      cellPadding,
      lineColor: [220, 220, 220],
      lineWidth: 0.25,
      // Wrap long cell content onto multiple lines (Excel-style) instead of
      // letting it overflow the cell; autoTable then grows the row height.
      overflow: 'linebreak',
      valign: 'middle',
    },
    headStyles: {
      font: PDF_FONT,
      fillColor: [30, 58, 95],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    // Cap column widths so a single wide column can't blow past the page; the
    // remaining width is shared and content wraps within it.
    tableWidth: 'auto',
    alternateRowStyles: {
      fillColor: [248, 249, 250],
    },
    margin: { left: 14, right: 14 },
    ...(matrix
      ? {
          horizontalPageBreak: true,
          horizontalPageBreakRepeat: 0,
          // A row split over two pages loses the rest of its name on the
          // column pages that follow: autoTable cuts the row in place.
          rowPageBreak: 'avoid' as const,
          columnStyles: { 0: { cellWidth: MATRIX_NAME_WIDTH } },
        }
      : {}),
  });

  // Return the final Y position after the table
  return (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
}

const NUMERIC_HEADERS = new Set([
  'Amount', 'Value', '%', 'Count', 'Total', 'Balance',
  'Payment', 'Principal', 'Interest', 'Average', 'Avg Amount',
  '6-Mo Total', 'Total Paid', 'Payments', 'Total Income',
  'Total Expenses', 'Total Deductions',
  'Quantity', 'Price', 'Budgeted', 'Actual', 'Score',
  'Rate', 'Yield', 'Return', 'Weight', 'Allocation',
  'Market Value', 'Net', 'Confidence', 'Return %',
  'Proceeds', 'Cost Basis', 'Gain/Loss',
  'Total Value', '% of Portfolio', 'Holdings', 'Native Value',
  '% Used', 'Score Impact', 'Avg Budget', 'Avg Actual',
  'Total Variance', 'Spent', 'Remaining', 'Direct Value',
  'ETF Value', 'Typical/Mo', '% Change', 'Current Balance',
  'Interest Rate', 'Payment Amount', 'Variance',
]);

function isNumericHeader(header: string): boolean {
  return NUMERIC_HEADERS.has(header);
}
