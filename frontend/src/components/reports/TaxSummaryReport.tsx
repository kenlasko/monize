'use client';

import { useMemo } from 'react';
import { useReportState } from '@/hooks/useReportState';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import { Select } from '@/components/ui/Select';
import { EmptyState } from '@/components/ui/EmptyState';
import { PartialTotal } from '@/components/ui/PartialTotal';
import { buttonClassName } from '@/components/ui/Button';
import { CARD_CLASS } from '@/components/ui/Card';
import { ReportToolbarActions } from '@/components/reports/ReportToolbarActions';
import { ReportToolbar } from '@/components/reports/ReportToolbar';
import { ReportError } from '@/components/reports/ReportError';
import { PartialDataNotice } from '@/components/reports/PartialDataNotice';
import { TaxSummarySectionCard, formLabel, sectionShowsClaimable } from '@/components/reports/TaxSummarySectionCard';
import { builtInReportsApi } from '@/lib/built-in-reports';
import { exportToCsv } from '@/lib/csv-export';
import { reportTotal } from '@/lib/currency-total';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useReportData } from '@/hooks/useReportData';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { usePreferencesStore } from '@/store/preferencesStore';
import { useTaxSummaryPlanHref } from '@/hooks/useTaxSummaryPlanHref';
import {
  currentTaxYear,
  hasPlanNode,
  hasUnalignedPlan,
  taxSummaryLeafRows,
  taxYearLabel,
  taxYearStartOf,
} from '@/lib/tax-summary';
import type { TaxSummaryResponse, TaxTotalFigure } from '@/types/built-in-reports';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';

type Translate = ReturnType<typeof useTranslations<'reports'>>;

/** How many tax years the picker offers, counting back from the current one. */
const YEARS_OFFERED = 5;

const LINK_CLASS =
  'font-medium text-blue-600 hover:underline dark:text-blue-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded';

const EMPHASIS_CLASS = 'font-semibold text-gray-700 dark:text-gray-200';

export interface TaxSummaryCsv {
  headers: string[];
  rows: (string | number | null)[][];
}

/**
 * The CSV: one row per category and plan node, with its form, copy and line, the tags the
 * line requires of it, and its figures as the server sent them. A figure that could not be converted is an empty cell
 * (never 0), and the last column names the currencies that had no rate.
 */
export function taxSummaryCsv(response: TaxSummaryResponse, t: Translate): TaxSummaryCsv {
  const headers = [
    t('taxSummary.csvColForm'),
    t('taxSummary.csvColCopy'),
    t('taxSummary.csvColLineNumber'),
    t('taxSummary.csvColLineName'),
    t('taxSummary.csvColCategory'),
    t('taxSummary.csvColRequiredTags'),
    t('taxSummary.csvColPayees'),
    t('taxSummary.csvColTreatment'),
    t('taxSummary.csvColPercentage'),
    t('taxSummary.csvColAmount'),
    t('taxSummary.csvColClaimable'),
    t('taxSummary.csvColTransactions'),
    t('taxSummary.csvColWithReceipts'),
    t('taxSummary.csvColMissingRates'),
    t('taxSummary.csvColWindowStart'),
    t('taxSummary.csvColWindowEnd'),
  ];
  const rows = taxSummaryLeafRows(response).map(({ section, form, line, category, plan }) => {
    const where = [
      form.formName ?? t('taxSummary.unassignedForm'),
      form.copy,
      line.lineNumber,
      line.lineName,
    ];
    const treatment = t(`taxSummary.treatments.${section.treatment}`);
    // A plan node counts over its own window, so the window's dates are the
    // columns a category leaves empty.
    if (plan) {
      return [
        ...where,
        plan.name,
        '',
        '',
        treatment,
        null,
        plan.total,
        plan.claimable,
        plan.transactionCount,
        plan.withAttachmentCount,
        plan.missingCurrencies.join(', '),
        plan.startDate,
        plan.endDate,
      ];
    }
    return [
      ...where,
      category.name,
      // The tags the line requires of the category (issue #3021): its figures
      // on this line count only rows carrying one of them.
      (category.requiredTagNames ?? []).join(', '),
      // The payees the line counts the category for (issue #3044).
      category.mixedRules === true
        ? t('taxSummary.mixedRulesBadge')
        : category.payeeMode && category.payeeMode !== 'any'
          ? t(`taxSummary.payeesBadge.${category.payeeMode}`, {
              payees: (category.payeeNames ?? []).join(', '),
            })
          : '',
      treatment,
      category.percentage,
      category.total,
      category.claimable,
      category.transactionCount,
      category.withAttachmentCount,
      category.missingCurrencies.join(', '),
      '',
      '',
    ];
  });
  return { headers, rows };
}

function TaxTotalTile({
  label,
  figure,
  of,
  response,
  className,
}: {
  label: string;
  figure: TaxTotalFigure;
  /** The amount recorded, under a claimable figure. */
  of?: TaxTotalFigure;
  response: TaxSummaryResponse;
  className: string;
}) {
  const t = useTranslations('reports');
  const { formatCurrency } = useNumberFormat();
  const currency = response.currency;
  const partial = figure.headline === null;
  return (
    <div className={`${CARD_CLASS} ui-rep-tile p-4`}>
      <div className="text-sm text-gray-500 dark:text-gray-400">
        {partial ? t('taxSummary.knownSubtotalOf', { label }) : label}
      </div>
      <div className={`text-2xl font-bold ${className}`}>
        {figure.headline === null ? (
          <PartialTotal total={reportTotal(figure.known, response)} displayCurrency={currency}>
            {formatCurrency(figure.known, currency)}
          </PartialTotal>
        ) : (
          formatCurrency(figure.headline, currency)
        )}
      </div>
      {of && (
        <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          {of.headline !== null
            ? t('taxSummary.tiles.ofTotal', {
                amount: formatCurrency(of.headline, currency),
              })
            : t('taxSummary.tiles.ofKnownTotal', {
                amount: formatCurrency(of.known, currency),
              })}
        </div>
      )}
    </div>
  );
}

function TaxSummaryBody({ response }: { response: TaxSummaryResponse }) {
  const t = useTranslations('reports');
  // Fetched only when the report has a plan node, and never blocks it.
  const planHref = useTaxSummaryPlanHref(hasPlanNode(response));
  const { totals, taxYear, currency } = response;

  if (response.sections.length === 0) {
    return (
      <div className={CARD_CLASS}>
        <EmptyState
          title={t('taxSummary.emptyTitle', { label: taxYear.label })}
          className="px-6 sm:px-10"
          description={
            <div className="space-y-2">
              {response.untaggedRowCount === 0 && (
                <p>
                  {t.rich('taxSummary.emptyIncludeHint', {
                    categories: (chunks) => (
                      <Link href="/categories" className={LINK_CLASS}>
                        {chunks}
                      </Link>
                    ),
                    b: (chunks) => <strong className={EMPHASIS_CLASS}>{chunks}</strong>,
                  })}
                </p>
              )}
              <p>
                {t.rich('taxSummary.emptyFormsHint', {
                  forms: (chunks) => (
                    <Link href="/taxes/forms" className={LINK_CLASS}>
                      {chunks}
                    </Link>
                  ),
                  b: (chunks) => <strong className={EMPHASIS_CLASS}>{chunks}</strong>,
                })}
              </p>
            </div>
          }
          help="taxForms"
          action={
            <div className="flex flex-wrap justify-center gap-3">
              <Link href="/categories" className={buttonClassName('primary', 'sm')}>
                {t('taxSummary.emptyCategoriesAction')}
              </Link>
              <Link href="/taxes/forms" className={buttonClassName('outline', 'sm')}>
                {t('taxSummary.emptyTaxFormsAction')}
              </Link>
            </div>
          }
        />
      </div>
    );
  }

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <TaxTotalTile
          label={t('taxSummary.tiles.taxableIncome')}
          figure={totals.taxableIncome}
          response={response}
          className="text-green-600 dark:text-green-400"
        />
        <TaxTotalTile
          label={t('taxSummary.tiles.nonTaxableIncome')}
          figure={totals.nonTaxableIncome}
          response={response}
          className="text-gray-700 dark:text-gray-300"
        />
        <TaxTotalTile
          label={t('taxSummary.tiles.deductible')}
          figure={totals.deductibleClaimable}
          of={totals.deductible}
          response={response}
          className="text-blue-600 dark:text-blue-400"
        />
        <TaxTotalTile
          label={t('taxSummary.tiles.credit')}
          figure={totals.creditClaimable}
          of={totals.credit}
          response={response}
          className="text-purple-600 dark:text-purple-400"
        />
        <TaxTotalTile
          label={t('taxSummary.tiles.taxPaid')}
          figure={totals.taxPaid}
          response={response}
          className="text-red-600 dark:text-red-400"
        />
      </div>

      {hasUnalignedPlan(response) && (
        <p
          className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900 dark:bg-blue-900/20 dark:text-blue-100"
          data-testid="tax-summary-plan-window-note"
        >
          {t.rich('taxSummary.planWindowHint', {
            link: (chunks) => (
              <Link href="/taxes/retirement-accounts" className={LINK_CLASS}>
                {chunks}
              </Link>
            ),
          })}
        </p>
      )}

      {response.sections.map((section) => (
        <TaxSummarySectionCard
          key={section.treatment}
          section={section}
          taxYear={taxYear}
          currency={currency}
          planHref={planHref}
        />
      ))}
    </>
  );
}

/**
 * The Tax Summary (docs/specs/category-tax-groups.md section 11): the
 * categories included on tax reports for one tax year, by treatment, form and
 * copy, line and category, every figure the server's.
 */
export function TaxSummaryReport() {
  const t = useTranslations('reports');
  const { formatCurrency } = useNumberFormat();
  const { formatDate } = useDateFormat();
  const today = useFinancialToday();
  const startMonth = usePreferencesStore((s) => s.preferences?.taxYearStartMonth);
  const startDay = usePreferencesStore((s) => s.preferences?.taxYearStartDay);
  const start = useMemo(
    () =>
      taxYearStartOf({
        taxYearStartMonth: startMonth,
        taxYearStartDay: startDay,
      }),
    [startMonth, startDay],
  );
  const defaultYear = currentTaxYear(today, start);
  // `null` follows the current tax year, so a preference that loads (or
  // changes) after the first render still picks the right one.
  const [chosenYear, setChosenYear] = useReportState<number | null>('year', null);
  const selectedYear = chosenYear ?? defaultYear;

  const yearOptions = useMemo(() => {
    const years = Array.from({ length: YEARS_OFFERED }, (_, i) => defaultYear - i);
    if (!years.includes(selectedYear)) years.push(selectedYear);
    return years.map((year) => ({
      value: String(year),
      label: taxYearLabel(year, start),
    }));
  }, [defaultYear, selectedYear, start]);

  const { data, isLoading, error, reload } = useReportData(
    () => builtInReportsApi.getTaxSummary(selectedYear),
    [selectedYear],
  );
  const response = data && data.taxYear?.year === selectedYear ? data : null;

  const handleExportCsv = () => {
    if (!response) return;
    const { headers, rows } = taxSummaryCsv(response, t);
    exportToCsv(`tax-summary-${response.taxYear.label}`, headers, rows);
  };

  const handleExportPdf = async () => {
    if (!response) return;
    const { exportToPdf } = await import('@/lib/pdf-export');
    const money = (value: number | null, known: number) =>
      value !== null
        ? formatCurrency(value, response.currency)
        : t('taxSummary.pdfPartialSuffix', {
            amount: formatCurrency(known, response.currency),
          });
    const rows = taxSummaryLeafRows(response).map(({ section, form, line, category, plan }) => {
      const leaf = plan ?? category;
      return [
        t(`taxSummary.treatments.${section.treatment}`),
        formLabel(form, t),
        [line.lineNumber, line.lineName].filter(Boolean).join(' '),
        plan && !plan.aligned
          ? t('taxSummary.planWindowName', {
              name: plan.name,
              start: formatDate(plan.startDate),
              end: formatDate(plan.endDate),
            })
          : leaf.name,
        money(leaf.total, leaf.knownTotal),
        sectionShowsClaimable(section) ? money(leaf.claimable, leaf.knownClaimable) : '',
        leaf.transactionCount > 0
          ? t('taxSummary.coverage', {
              withAttachment: leaf.withAttachmentCount,
              count: leaf.transactionCount,
            })
          : '',
      ];
    });
    await exportToPdf({
      title: t('taxSummary.pdfTitle', { label: response.taxYear.label }),
      subtitle: t('taxSummary.yearRange', {
        start: formatDate(response.taxYear.startDate),
        end: formatDate(response.taxYear.endDate),
      }),
      tableData: {
        headers: [
          t('taxSummary.csvColTreatment'),
          t('taxSummary.csvColForm'),
          t('taxSummary.csvColLineName'),
          t('taxSummary.csvColCategory'),
          t('taxSummary.colTotal'),
          t('taxSummary.colClaimable'),
          t('taxSummary.colReceipts'),
        ],
        rows,
      },
      filename: `tax-summary-${response.taxYear.label}`,
    });
  };

  const exportDisabled = !response || response.sections.length === 0;

  return (
    <div className="space-y-6">
      <div className={`${CARD_CLASS} p-4`} {...tourAnchor(TOUR_ANCHORS.taxSummaryToolbar)}>
        <ReportToolbar
          dateRange={
            <div className="flex items-center gap-2">
              <label
                htmlFor="tax-summary-year"
                className="text-sm font-medium text-gray-700 dark:text-gray-300 whitespace-nowrap"
              >
                {t('taxSummary.taxYear')}
              </label>
              <div className="w-36">
                <Select
                  id="tax-summary-year"
                  value={String(selectedYear)}
                  onChange={(e) => setChosenYear(Number(e.target.value))}
                  options={yearOptions}
                />
              </div>
            </div>
          }
          actions={
            <ReportToolbarActions onExportCsv={handleExportCsv} onExportPdf={handleExportPdf} disabled={exportDisabled} />
          }
        >
          <Link href="/taxes/forms" className={`${LINK_CLASS} text-sm`}>
            {t('taxSummary.manageFormsLink')}
          </Link>
        </ReportToolbar>
      </div>

      {error ? (
        <ReportError onRetry={reload} />
      ) : isLoading || !response ? (
        <div className={`${CARD_CLASS} p-6`}>
          <div className="space-y-4">
            <Skeleton className="h-8 w-1/3" />
            <Skeleton className="h-64 w-full" />
          </div>
        </div>
      ) : (
        <>
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
              {t('taxSummary.heading', { label: response.taxYear.label })}
            </h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {t('taxSummary.yearRange', {
                start: formatDate(response.taxYear.startDate),
                end: formatDate(response.taxYear.endDate),
              })}
            </p>
            <PartialDataNotice
              missingCurrencies={response.missingCurrencies}
              excludedCount={response.excludedCount}
              displayCurrency={response.currency}
            />
          </div>

          {response.uncountedTransferCount > 0 && (
            <p
              className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900 dark:bg-blue-900/20 dark:text-blue-100"
              data-testid="tax-summary-uncounted-transfers"
            >
              {t.rich('taxSummary.uncountedTransfersHint', {
                count: response.uncountedTransferCount,
                label: response.taxYear.label,
                link: (chunks) => (
                  <Link href="/accounts" className={LINK_CLASS}>
                    {chunks}
                  </Link>
                ),
              })}
            </p>
          )}

          <TaxSummaryBody response={response} />

          {response.untrackedCategoryCount > 0 && (
            <p className="text-sm text-gray-600 dark:text-gray-400" data-testid="tax-summary-untracked">
              {t.rich('taxSummary.untrackedHint', {
                count: response.untrackedCategoryCount,
                label: response.taxYear.label,
                link: (chunks) => (
                  <Link href="/categories" className={LINK_CLASS}>
                    {chunks}
                  </Link>
                ),
              })}
            </p>
          )}

          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
            <p className="text-base font-bold">{t('taxSummary.forReferenceOnly')}</p>
            <p className="mt-1">{t('taxSummary.forReferenceOnlyDesc')}</p>
          </div>
        </>
      )}
    </div>
  );
}
