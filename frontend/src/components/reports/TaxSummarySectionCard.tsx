'use client';

import { type MouseEvent, type ReactNode } from 'react';
import { useReportState } from '@/hooks/useReportState';
import Link from 'next/link';
import { useReportRouter } from '@/hooks/useReportRouter';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/Badge';
import { CARD_CLASS, HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { TABLE_BODY_CLASS, TABLE_CLASS, Td, Th } from '@/components/ui/Table';
import { INTERACTIVE_ROW_FOCUS_CLASS, activateOnKey } from '@/components/ui/interactive-row';
import { useDateFormat } from '@/hooks/useDateFormat';
import { TaxSummaryFigure } from '@/components/reports/TaxSummaryFigure';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import {
  categoryDrill,
  drillFilters,
  lineDrill,
  missingCurrenciesUnder,
  taxSummaryRegisterHref,
  type TaxSummaryDrill,
} from '@/lib/tax-summary';
import type {
  TaxSummaryCategory,
  TaxSummaryCoverage,
  TaxSummaryForm,
  TaxSummaryLine,
  TaxSummaryPlan,
  TaxSummarySection,
  TaxYearRange,
} from '@/types/built-in-reports';

type Translate = ReturnType<typeof useTranslations<'reports'>>;

/** Whether a section's claimable figure can differ from its total (a percentage applies). */
export function sectionShowsClaimable(section: Pick<TaxSummarySection, 'treatment'>): boolean {
  return section.treatment === 'DEDUCTIBLE' || section.treatment === 'CREDIT';
}

/** The form's heading: its name and copy, or Unassigned. */
export function formLabel(form: TaxSummaryForm, t: Translate): string {
  const name = form.formName ?? t('taxSummary.unassignedForm');
  return form.copy ? t('taxSummary.formWithCopy', { form: name, copy: form.copy }) : name;
}

/** The line's heading: its number and name, or "No line". */
export function lineLabel(line: TaxSummaryLine, t: Translate): string {
  const name = line.lineName ?? t('taxSummary.noLine');
  return line.lineNumber ? t('taxSummary.lineWithNumber', { number: line.lineNumber, name }) : name;
}

/** A click on a control inside the row (a toggle, a link, a tooltip) is that control's. */
function fromControl(event: MouseEvent<Element>): boolean {
  return event.target instanceof Element && event.target.closest('a, button') !== null;
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden="true"
      className={`h-4 w-4 flex-shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`}
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
    >
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
    </svg>
  );
}

function ToggleButton({
  open,
  name,
  onToggle,
  t,
}: {
  open: boolean;
  name: string;
  onToggle: () => void;
  t: Translate;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={open ? t('taxSummary.collapse', { name }) : t('taxSummary.expand', { name })}
      onClick={onToggle}
      className="rounded p-0.5 text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      <Chevron open={open} />
    </button>
  );
}

/**
 * "N of M with receipts". While some transactions have no attachment the pill
 * is a link to the register showing only those (`-has:attachment`).
 */
function CoveragePill({
  coverage,
  drill,
  taxYear,
  t,
}: {
  coverage: TaxSummaryCoverage;
  /** `null`: no one register filter shows these rows, so the pill is no link. */
  drill: TaxSummaryDrill | null;
  taxYear: TaxYearRange;
  t: Translate;
}) {
  const { transactionCount, withAttachmentCount } = coverage;
  if (transactionCount === 0) {
    return <span className="text-xs text-gray-500 dark:text-gray-400">{t('taxSummary.noCoverage')}</span>;
  }
  const label = t('taxSummary.coverage', {
    withAttachment: withAttachmentCount,
    count: transactionCount,
  });
  if (withAttachmentCount >= transactionCount) {
    return <Badge variant="green">{label}</Badge>;
  }
  if (!drill) return <Badge variant="amber">{label}</Badge>;
  return (
    <Badge
      as={Link}
      variant="amber"
      href={taxSummaryRegisterHref(drill.categoryIds, taxYear, {
        missingReceipts: true,
        ...drillFilters(drill),
      })}
      aria-label={t('taxSummary.missingReceiptsLink', {
        withAttachment: withAttachmentCount,
        count: transactionCount,
        missing: transactionCount - withAttachmentCount,
      })}
      className="hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      {label}
    </Badge>
  );
}

interface FigureCellsProps {
  node: TaxSummarySection | TaxSummaryForm | TaxSummaryLine | TaxSummaryCategory | TaxSummaryPlan;
  showClaimable: boolean;
  currency: string;
}

function FigureCells({ node, showClaimable, currency }: FigureCellsProps) {
  const missing = missingCurrenciesUnder(node);
  return (
    <>
      <Td align="right" className="whitespace-nowrap tabular-nums">
        <TaxSummaryFigure value={node.total} known={node.knownTotal} missingCurrencies={missing} currency={currency} />
      </Td>
      {showClaimable && (
        <Td align="right" className="whitespace-nowrap tabular-nums">
          <TaxSummaryFigure
            value={node.claimable}
            known={node.knownClaimable}
            missingCurrencies={missing}
            currency={currency}
          />
        </Td>
      )}
    </>
  );
}

/** A row that opens the register at `href`; a plain row when there is none. */
function DrillRow({ href, children, className }: { href: string | null; children: ReactNode; className?: string }) {
  const router = useReportRouter();
  if (href === null) return <tr className={className}>{children}</tr>;
  const open = () => router.push(href);
  return (
    <tr
      role="row"
      tabIndex={0}
      className={`cursor-pointer ${HOVER_ROW_ON_CARD} ${INTERACTIVE_ROW_FOCUS_CLASS} ${className ?? ''}`}
      onClick={(event) => {
        if (!fromControl(event)) open();
      }}
      onKeyDown={activateOnKey((event) => {
        if (event.target === event.currentTarget) open();
      })}
    >
      {children}
    </tr>
  );
}

/**
 * One retirement plan node under a line: the plan and kind, its window when it
 * is not the tax year, and figures as for a category. Its pill is never a link:
 * a receipt on either side of a transfer counts, which no register filter shows.
 */
function PlanRow({
  plan,
  href,
  showClaimable,
  currency,
  taxYear,
  t,
}: {
  plan: TaxSummaryPlan;
  href: string | null;
  showClaimable: boolean;
  currency: string;
  taxYear: TaxYearRange;
  t: Translate;
}) {
  const { formatDate } = useDateFormat();
  return (
    <DrillRow href={href}>
      <Td className="pl-16">
        <span className="flex flex-wrap items-center gap-2">
          <span>
            {plan.aligned
              ? plan.name
              : t('taxSummary.planWindowName', {
                  name: plan.name,
                  start: formatDate(plan.startDate),
                  end: formatDate(plan.endDate),
                })}
          </span>
          <Badge variant="gray">{t('taxSummary.planBadge')}</Badge>
        </span>
      </Td>
      <FigureCells node={plan} showClaimable={showClaimable} currency={currency} />
      <Td align="right">
        <CoveragePill coverage={plan} drill={null} taxYear={taxYear} t={t} />
      </Td>
    </DrillRow>
  );
}

interface TaxSummarySectionCardProps {
  section: TaxSummarySection;
  taxYear: TaxYearRange;
  currency: string;
  /** The register a plan node opens, `null` while unknown. */
  planHref?: (plan: TaxSummaryPlan) => string | null;
}

/**
 * One treatment of the Tax Summary: a collapsible card whose table lists each
 * form (collapsible), its lines (collapsible to their categories) and their
 * categories, with Total, Claimable where a percentage can apply, and receipt
 * coverage. A line, category or plan row drills to the register.
 */
export function TaxSummarySectionCard({ section, taxYear, currency, planHref }: TaxSummarySectionCardProps) {
  const t = useTranslations('reports');
  const { formatCurrency, formatPercentTrimmed } = useNumberFormat();
  const [open, setOpen] = useReportState(`tax-section:${section.treatment}:open`, true);
  const [collapsed, setCollapsed] = useReportState<ReadonlySet<string>>(`tax-section:${section.treatment}:collapsed`, () => new Set());
  const showClaimable = sectionShowsClaimable(section);
  const title = t(`taxSummary.treatments.${section.treatment}`);
  const missing = missingCurrenciesUnder(section);
  const bodyId = `tax-section-${section.treatment}`;

  const toggle = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const money = (value: number) => formatCurrency(value, currency);
  const totalText =
    section.total !== null
      ? t('taxSummary.sectionTotal', { amount: money(section.total) })
      : t('taxSummary.sectionKnownTotal', {
          amount: money(section.knownTotal),
        });
  const claimableText =
    section.claimable !== null
      ? t('taxSummary.sectionClaimable', { amount: money(section.claimable) })
      : t('taxSummary.sectionKnownClaimable', {
          amount: money(section.knownClaimable),
        });

  return (
    <section className={`${CARD_CLASS} overflow-hidden`} aria-label={title}>
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((v) => !v)}
          className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
        >
          <span className="flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-gray-100">
            <Chevron open={open} />
            {title}
          </span>
          <span className="flex flex-wrap gap-x-4 text-sm text-gray-700 dark:text-gray-300 sm:ml-auto">
            <span className="whitespace-nowrap">{totalText}</span>
            {showClaimable && <span className="whitespace-nowrap">{claimableText}</span>}
          </span>
        </button>
      </h3>
      {(section.total === null || section.claimable === null) && missing.length > 0 && (
        <p className="px-4 pb-2 text-xs text-amber-600 dark:text-amber-400" role="note">
          {t('taxSummary.partialFigure', {
            currencies: missing.join(', '),
            displayCurrency: currency,
          })}
        </p>
      )}
      {open && (
        <div id={bodyId} className="overflow-x-auto border-t border-gray-200 dark:border-gray-700">
          <table className={TABLE_CLASS}>
            <thead>
              <tr>
                <Th>{t('taxSummary.colName')}</Th>
                <Th align="right">{t('taxSummary.colTotal')}</Th>
                {showClaimable && <Th align="right">{t('taxSummary.colClaimable')}</Th>}
                <Th align="right">{t('taxSummary.colReceipts')}</Th>
              </tr>
            </thead>
            {section.forms.map((form) => {
              const formKey = `form:${form.formId ?? ''}|${form.copy ?? ''}`;
              const formOpen = !collapsed.has(formKey);
              const formName = formLabel(form, t);
              return (
                <tbody key={formKey} className={TABLE_BODY_CLASS}>
                  <tr className="bg-gray-50 dark:bg-gray-900/40">
                    <Td className="font-semibold">
                      <span className="flex items-center gap-2">
                        <ToggleButton open={formOpen} name={formName} onToggle={() => toggle(formKey)} t={t} />
                        {formName}
                      </span>
                    </Td>
                    <FigureCells node={form} showClaimable={showClaimable} currency={currency} />
                    <Td />
                  </tr>
                  {formOpen &&
                    form.lines.map((line) => {
                      const lineKey = `${formKey}:line:${line.lineId ?? ''}`;
                      const lineOpen = !collapsed.has(lineKey);
                      const name = lineLabel(line, t);
                      const drill = lineDrill(line);
                      const lineHref = drill
                        ? taxSummaryRegisterHref(drill.categoryIds, taxYear, drillFilters(drill))
                        : null;
                      return [
                        <DrillRow key={lineKey} href={lineHref}>
                          <Td className="pl-8 font-medium">
                            <span className="flex items-center gap-2">
                              <ToggleButton open={lineOpen} name={name} onToggle={() => toggle(lineKey)} t={t} />
                              {name}
                            </span>
                          </Td>
                          <FigureCells node={line} showClaimable={showClaimable} currency={currency} />
                          <Td align="right">
                            <CoveragePill coverage={line} drill={drill} taxYear={taxYear} t={t} />
                          </Td>
                        </DrillRow>,
                        ...(lineOpen
                          ? line.categories.map((category) => {
                              const categoryRule = categoryDrill(category);
                              return (
                                <DrillRow
                                  key={`${lineKey}:${category.categoryId}`}
                                  href={
                                    categoryRule
                                      ? taxSummaryRegisterHref(
                                          [category.categoryId],
                                          taxYear,
                                          drillFilters(categoryRule),
                                        )
                                      : null
                                  }
                                >
                                  <Td className="pl-16">
                                    <span className="flex flex-wrap items-center gap-2">
                                      <span>{category.name}</span>
                                      {category.percentage !== null && (
                                        <Badge variant="blue">{formatPercentTrimmed(category.percentage)}</Badge>
                                      )}
                                      {category.requiredTagNames?.length > 0 && (
                                        <Badge variant="gray">
                                          {t('taxSummary.requiredTagsBadge', {
                                            tags: category.requiredTagNames.join(', '),
                                          })}
                                        </Badge>
                                      )}
                                      {category.payeeMode && category.payeeMode !== 'any' && (
                                        <Badge variant="gray">
                                          {t(`taxSummary.payeesBadge.${category.payeeMode}`, {
                                            payees: (category.payeeNames ?? []).join(', '),
                                          })}
                                        </Badge>
                                      )}
                                      {category.mixedRules === true && (
                                        <Badge variant="gray">{t('taxSummary.mixedRulesBadge')}</Badge>
                                      )}
                                      {(category.planTransactionCount ?? 0) > 0 && (
                                        <Badge variant="gray">
                                          {t('taxSummary.inPlansBadge', { count: category.planTransactionCount ?? 0 })}
                                        </Badge>
                                      )}
                                    </span>
                                  </Td>
                                  <FigureCells node={category} showClaimable={showClaimable} currency={currency} />
                                  <Td align="right">
                                    <CoveragePill
                                      coverage={category}
                                      drill={categoryRule}
                                      taxYear={taxYear}
                                      t={t}
                                    />
                                  </Td>
                                </DrillRow>
                              );
                            })
                          : []),
                        ...(lineOpen
                          ? line.plans.map((plan) => (
                              <PlanRow
                                key={`${lineKey}:plan:${plan.planId}:${plan.kindId}`}
                                plan={plan}
                                href={planHref?.(plan) ?? null}
                                showClaimable={showClaimable}
                                currency={currency}
                                taxYear={taxYear}
                                t={t}
                              />
                            ))
                          : []),
                      ];
                    })}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
    </section>
  );
}
