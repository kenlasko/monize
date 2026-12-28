'use client';

import { useTranslations } from 'next-intl';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { exportCsvSections, exportToCsv, type CsvValue } from '@/lib/csv-export';
import { pivotExportRows, pivotFigureText } from '@/lib/pivot-table';
import { PivotPercentOf, type PivotAxisResult, type PivotFigure, type PivotHeader, type PivotResult } from '@/types/pivot';

export interface PivotPresentation {
  /** A figure's value as the reader reads it (money, or a count). */
  formatValue: (value: number) => string;
  /** A header's label in the reader's language, on the axis it is on. */
  headerLabel: (axis: PivotAxisResult, header: PivotHeader) => string;
  /** An axis's name, for the corner cell. */
  fieldLabel: (axis: PivotAxisResult) => string;
}

/** A table the exports carry below the pivot (its reconciliation). */
export interface PivotExportSection {
  title: string;
  headers: string[];
  /** A figure as the number a spreadsheet takes, or its text when partial. */
  csvRows: CsvValue[][];
  pdfRows: string[][];
}

/**
 * How a pivot reads (its figures, shares, corner and overlap note) and its CSV
 * and PDF exports, shared by the table and by a viewer whose own toolbar
 * exports it. The exports list every row, a folded subtotal's children too.
 */
export function usePivotPresentation(
  pivot: PivotResult | null,
  { formatValue, headerLabel, fieldLabel }: PivotPresentation,
  exportAs: { title: string; filename: string; section?: PivotExportSection },
) {
  const t = useTranslations('reports');
  const tc = useTranslations('common');
  const { formatPercent } = useNumberFormat();

  const labels = {
    knownPart: (amount: string) => t('pivot.knownPart', { amount }),
    partial: t('pivot.partial'),
    unknown: tc('unknownAmount.srLabel'),
  };
  const valueText = (figure: PivotFigure | undefined) => pivotFigureText(figure, formatValue, labels);
  const shareText = (figure: PivotFigure | undefined) =>
    figure?.percentage === undefined || figure.percentage === null ? '' : formatPercent(figure.percentage, 1);
  /** The figure and, when one is shown, its share, as the PDF and a screen reader read it. */
  const figureWithShare = (figure: PivotFigure | undefined) => {
    const share = shareText(figure);
    return share ? t('pivot.withShare', { amount: valueText(figure), share }) : valueText(figure);
  };
  const rowLabel = (header: PivotHeader) => (pivot ? headerLabel(pivot.rows, header) : header.label);
  const columnLabel = (header: PivotHeader) => (pivot ? headerLabel(pivot.columns, header) : header.label);
  const totalLabel = (axis: PivotAxisResult | undefined) =>
    axis?.total ? headerLabel(axis, axis.total) : t('pivot.total');
  const totalRow = totalLabel(pivot?.rows);
  const totalColumn = totalLabel(pivot?.columns);
  const corner = pivot
    ? t('pivot.corner', { rows: fieldLabel(pivot.rows), columns: fieldLabel(pivot.columns) })
    : '';
  const overlapNote = pivot && (pivot.rows.overlapping || pivot.columns.overlapping) ? t('pivot.overlapNote') : null;

  const onExportCsv = () => {
    if (!pivot) return;
    // A spreadsheet takes the number itself; a partial figure keeps its text.
    const raw = (figure: PivotFigure | undefined) =>
      figure === undefined ? '' : figure.value !== null && !figure.incomplete ? figure.value : valueText(figure);
    // A share asked for gets a column of its own beside each figure.
    const share =
      pivot.percentOf === PivotPercentOf.NONE ? undefined : (figure: PivotFigure | undefined) => shareText(figure);
    const { headers, body, total } = pivotExportRows(
      pivot,
      {
        corner,
        totalRow,
        totalColumn,
        rowLabel,
        columnLabel,
        shareLabel: (name) => t('pivot.shareColumn', { name }),
      },
      raw,
      share,
    );
    const rows = [...body, total];
    const { section } = exportAs;
    if (section) {
      exportCsvSections(exportAs.filename, [
        { headers, rows },
        { title: section.title, headers: section.headers, rows: section.csvRows },
      ]);
    } else {
      exportToCsv(exportAs.filename, headers, rows);
    }
  };

  const onExportPdf = async () => {
    if (!pivot) return;
    const { exportToPdf } = await import('@/lib/pdf-export');
    const text = (figure: PivotFigure | undefined) => figureWithShare(figure);
    const { headers, body, total } = pivotExportRows(
      pivot,
      { corner, totalRow, totalColumn, rowLabel, columnLabel },
      text,
    );
    await exportToPdf({
      title: exportAs.title,
      description: overlapNote ?? undefined,
      tableData: { headers, rows: body, totalRow: total },
      ...(exportAs.section
        ? {
            additionalTables: [
              { title: exportAs.section.title, headers: exportAs.section.headers, rows: exportAs.section.pdfRows },
            ],
          }
        : {}),
      filename: exportAs.filename,
    });
  };

  return {
    valueText,
    shareText,
    figureWithShare,
    rowLabel,
    columnLabel,
    totalRow,
    totalColumn,
    corner,
    overlapNote,
    onExportCsv,
    onExportPdf,
  };
}
