'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { PageLayout } from '@/components/layout/PageLayout';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/Card';
import { Badge, type BadgeVariant } from '@/components/ui/Badge';
import { Button, buttonClassName } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Select } from '@/components/ui/Select';
import { CellLabel, TABLE_CLASS, Td, Th } from '@/components/ui/Table';
import { ListTopToolbar } from '@/components/ui/ListTopToolbar';
import { ListBottomPager } from '@/components/ui/ListBottomPager';
import { SEGMENTED_TOOLBAR_GROUP_CLASS, toolbarSegmentClass } from '@/components/ui/segmented-control';
import { useAuthStore } from '@/store/authStore';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { withCurrencyCode } from '@/lib/format';
import { PAGE_SIZE } from '@/lib/constants';
import { termDepositRegisterApi, type TermDepositRegisterRow, type TermDepositStatus } from '@/lib/term-deposit-register';

const FILTERS = ['ALL', 'ACTIVE', 'MATURED'] as const;
type Filter = typeof FILTERS[number];
const ALL_INSTITUTIONS = 'all';
const STATUS_VARIANT: Record<TermDepositStatus, BadgeVariant> = {
  ACTIVE: 'green',
  MATURED: 'amber',
  CLOSED: 'gray',
  UNKNOWN: 'gray',
};
const REASON_KEYS: Record<string, string> = {
  unknown_principal: 'unknownPrincipal',
  unknown_acquisition: 'unknownAcquisition',
  unpriced_acquisition: 'unknownAcquisition',
  acquisition_after_partial_disposal: 'partialDisposal',
  quantity_only_action: 'quantityOnly',
  transferred_basis_unknown: 'transferredBasis',
  short_position: 'shortPosition',
  mixed_basis_currency: 'mixedBasis',
  basis_adjustment_unusable: 'basisAdjustment',
  exercise_basis_unknown: 'exerciseBasis',
};

function institutionKey(row: TermDepositRegisterRow): string {
  return row.institutionId
    ? `id:${row.institutionId}`
    : `name:${row.institutionName ?? ''}`;
}

function depositName(row: TermDepositRegisterRow): string {
  return row.securityName ?? row.accountName;
}

function depositHref(row: TermDepositRegisterRow, delegated: boolean): string {
  // The investment register is delegate-readable; the owner-only security
  // detail is not. The holding account remains a readable destination.
  return row.securityId && !delegated
    ? `/securities/${row.securityId}`
    : `/accounts/${row.accountId}`;
}

export default function TermDepositsPage() {
  return (
    <ProtectedRoute>
      <TermDepositsContent />
    </ProtectedRoute>
  );
}

function TermDepositsContent() {
  const t = useTranslations('investments');
  const userId = useAuthStore((s) => s.user?.id);
  const actingAs = useAuthStore((s) => s.actingAsUserId);
  const [attempt, setAttempt] = useState(0);
  return (
    <PageLayout>
      <main className="px-(--page-gutter) pt-6 pb-8">
        <PageHeader
          title={t('termDeposits.title')}
          help="investments"
          actions={
            <Link href="/investments" className={buttonClassName('outline')}>
              {t('page.title')}
            </Link>
          }
        />
        {userId && (
          <Register
            key={`${userId}:${actingAs ?? ''}:${attempt}`}
            delegated={!!actingAs}
            retry={() => setAttempt((n) => n + 1)}
          />
        )}
      </main>
    </PageLayout>
  );
}

function Register({ delegated, retry }: { delegated: boolean; retry: () => void }) {
  const t = useTranslations('investments.termDeposits');
  const common = useTranslations('common');
  const terms = useTranslations('securities.form.gic');
  const { formatDate } = useDateFormat();
  const { formatCurrency, formatPercentTrimmed, formatNumber } = useNumberFormat();
  const [rows, setRows] = useState<TermDepositRegisterRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [institution, setInstitution] = useState(ALL_INSTITUTIONS);
  const [page, setPage] = useState(1);

  useEffect(() => {
    let active = true;
    termDepositRegisterApi.list().then(
      (result) => { if (active) setRows(result); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, []);

  if (failed) {
    return (
      <Card padding="md" className="space-y-3">
        <p role="alert">{t('loadFailed')}</p>
        <Button variant="outline" onClick={retry}>{t('retry')}</Button>
      </Card>
    );
  }
  if (rows === null) return <LoadingSpinner text={common('loading')} />;

  const institutions = [...new Map(rows.map((row) => [
    institutionKey(row), row.institutionName ?? t('unknownInstitution'),
  ])).entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const institutionRows = rows.filter(
    (row) => institution === ALL_INSTITUTIONS || institutionKey(row) === institution,
  );
  const filtered = institutionRows.filter((row) => filter === 'ALL' || row.status === filter);
  const byTerm = new Map(rows.map((row) => [row.id, row]));
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paging = {
    currentPage: page,
    totalPages,
    totalItems: filtered.length,
    pageSize: PAGE_SIZE,
    onPageChange: setPage,
    itemName: t('positions'),
  };

  const principal = (amount: number | null, reason: string | null, currency: string) =>
    amount === null ? (
      <>
        <span>{t('unknown')}</span>
        <span className="block text-xs text-gray-500 dark:text-gray-400">
          {t(REASON_KEYS[reason ?? ''] ?? 'unknownBasis')}
        </span>
      </>
    ) : withCurrencyCode(formatCurrency(amount, currency), currency, '');

  const renewal = (id: string, key: 'previous' | 'next') => {
    const related = byTerm.get(id);
    if (!related) return null;
    return (
      <div key={`${key}:${id}`} className="text-xs wrap-anywhere">
        {t(key)}{' '}
        <Link
          href={depositHref(related, delegated)}
          className="text-blue-600 dark:text-blue-400 hover:underline"
        >
          {depositName(related)}
          {related.maturityDate && ` · ${formatDate(related.maturityDate)}`}
        </Link>
      </div>
    );
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className={SEGMENTED_TOOLBAR_GROUP_CLASS}>
          {FILTERS.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              className={toolbarSegmentClass(filter === value)}
              onClick={() => { setFilter(value); setPage(1); }}
            >
              {t(`filter.${value}`)} ({formatNumber(institutionRows.filter(
                (row) => value === 'ALL' || row.status === value,
              ).length, 0)})
            </button>
          ))}
        </div>
        <div className="w-full sm:w-64">
          <Select
            aria-label={t('institution')}
            value={institution}
            onChange={(event) => { setInstitution(event.target.value); setPage(1); }}
            options={[{ value: ALL_INSTITUTIONS, label: t('allInstitutions') }, ...institutions]}
          />
        </div>
      </div>
      <Card>
        {filtered.length > 0 && <ListTopToolbar {...paging} />}
        {filtered.length === 0 ? (
          <EmptyState title={rows.length === 0 ? t('empty') : t('noMatches')} />
        ) : (
          <table className={`${TABLE_CLASS} block w-full lg:table`}>
            <thead className="hidden lg:table-header-group bg-gray-50 dark:bg-gray-800">
              <tr>
                <Th scope="col">{t('deposit')}</Th>
                <Th scope="col">{terms('issueDate')}</Th>
                <Th scope="col" aria-sort="ascending">{terms('maturityDate')}</Th>
                <Th scope="col" align="right">{terms('annualRate')}</Th>
                <Th scope="col" align="right">{t('originalPrincipal')}</Th>
                <Th scope="col" align="right">{t('remainingPrincipal')}</Th>
              </tr>
            </thead>
            <tbody className="block lg:table-row-group">
              {filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((row) => (
                <tr key={row.positionKey} className="grid grid-cols-2 lg:table-row">
                  <Td className="col-span-2 min-w-0 lg:table-cell wrap-anywhere">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        className="font-medium text-blue-600 dark:text-blue-400 hover:underline"
                        href={depositHref(row, delegated)}
                      >
                        {depositName(row)}
                      </Link>
                      <Badge variant={STATUS_VARIANT[row.status]}>{t(`status.${row.status}`)}</Badge>
                    </div>
                    <div className="text-xs text-gray-500 dark:text-gray-400 wrap-anywhere">
                      {row.securityName && <>{row.accountName} · </>}
                      {row.institutionName ?? t('unknownInstitution')} · {row.currencyCode}
                    </div>
                    {row.contractNumber && <div className="text-xs">{terms('contractNumber')}: {row.contractNumber}</div>}
                    {row.previousId && renewal(row.previousId, 'previous')}
                    {row.nextIds.map((id) => renewal(id, 'next'))}
                    <details className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                      <summary className="cursor-pointer">{terms('moreDetails')}</summary>
                      <div>{terms('paymentFrequency')}: {row.paymentFrequency
                        ? terms(`paymentFrequencies.${row.paymentFrequency}`) : terms('notStated')}</div>
                      <div>{terms('paymentDay')}: {row.paymentDay
                        ? terms(`paymentDays.${row.paymentDay}`) : terms('notStated')}</div>
                      <div>{terms('compounding')}: {row.compounding
                        ? terms(`compoundings.${row.compounding}`) : terms('notStated')}</div>
                      <div>{terms('dayCount')}: {row.dayCount
                        ? terms(`dayCounts.${row.dayCount}`)
                        : terms('dayCountAssumed', { method: terms('dayCounts.ACTUAL_365_366') })}</div>
                    </details>
                  </Td>
                  <Td className="min-w-0 lg:table-cell">
                    <CellLabel className="lg:hidden">{terms('issueDate')}</CellLabel>
                    {row.issueDate ? formatDate(row.issueDate) : t('unknown')}
                  </Td>
                  <Td className="min-w-0 lg:table-cell">
                    <CellLabel className="lg:hidden">{terms('maturityDate')}</CellLabel>
                    {row.maturityDate ? formatDate(row.maturityDate) : t('unknown')}
                  </Td>
                  <Td className="col-span-2 min-w-0 text-left lg:text-right lg:table-cell tabular-nums">
                    <CellLabel className="lg:hidden">{terms('annualRate')}</CellLabel>
                    {row.annualRate === null ? t('unknown') : formatPercentTrimmed(row.annualRate)}
                  </Td>
                  <Td className="min-w-0 text-left lg:text-right lg:table-cell tabular-nums wrap-anywhere">
                    <CellLabel className="lg:hidden">{t('originalPrincipal')}</CellLabel>
                    {principal(row.originalPrincipal, row.originalPrincipalReason, row.currencyCode)}
                  </Td>
                  <Td className="min-w-0 text-left lg:text-right lg:table-cell tabular-nums wrap-anywhere">
                    <CellLabel className="lg:hidden">{t('remainingPrincipal')}</CellLabel>
                    {principal(row.remainingPrincipal, row.remainingPrincipalReason, row.currencyCode)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <ListBottomPager {...paging} totalLabel={t('count', { count: filtered.length })} />
    </>
  );
}
