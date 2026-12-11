'use client';

import { useTranslations } from 'next-intl';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type {
  KmySyncResult,
  KmySyncRowSummary,
  MnyImportOptionsInput,
} from '@/lib/import-mny';
import { Th } from '@/components/ui/Table';

/** The choice a gated start needs (docs/specs/kmymoney-sync.md 6.3). */
export type KmySyncStartChoice = 'startFresh' | 'alongside' | null;

/** Which of the two a gated start's options say, or null when neither. */
export function kmySyncStartChoice(
  options: MnyImportOptionsInput,
): KmySyncStartChoice {
  if (options.wipeExistingData) return 'startFresh';
  if (options.importAlongside) return 'alongside';
  return null;
}

/** Whether the start must wait for a choice: gated and neither chosen. */
export function kmySyncStartBlocked(
  sync: KmySyncResult | undefined,
  options: MnyImportOptionsInput,
): boolean {
  return sync?.needsStartFresh === true && kmySyncStartChoice(options) === null;
}

interface KmySyncPanelProps {
  sync: KmySyncResult;
  /** `preview` offers the gated start's choice; `result` reports what was done. */
  variant: 'preview' | 'result';
  options?: MnyImportOptionsInput;
  onSetOption?: <K extends keyof MnyImportOptionsInput>(
    key: K,
    value: MnyImportOptionsInput[K],
  ) => void;
}

/**
 * What a KMyMoney upload does as a sync: whether Monize knows the file, the
 * choice a profile with unkeyed KMyMoney data needs, the counts, and every
 * transaction Monize kept in its own version or after KMyMoney deleted it, so
 * a person can bring Monize into line by hand.
 */
export function KmySyncPanel({
  sync,
  variant,
  options = {},
  onSetOption,
}: KmySyncPanelProps) {
  const t = useTranslations('import');
  const { formatDate, formatDateTime } = useDateFormat();
  const { formatNumber, formatCurrency } = useNumberFormat();
  const choice = kmySyncStartChoice(options);

  const notice =
    sync.mode === 'sync' && sync.lastSyncedAt !== null
      ? t('kmySync.knownFile', { date: formatDateTime(sync.lastSyncedAt) })
      : sync.mode === 'withoutKeys'
        ? t('kmySync.noFileIdentity')
        : sync.otherFileSyncedAt !== null
          ? t('kmySync.otherFile', {
              // An instant, shown in the user's own time zone.
              date: formatDateTime(sync.otherFileSyncedAt),
            })
          : t('kmySync.firstImport');

  const choose = (next: Exclude<KmySyncStartChoice, null>) => {
    onSetOption?.('wipeExistingData', next === 'startFresh');
    onSetOption?.('importAlongside', next === 'alongside');
  };

  const tiles: Array<[keyof KmySyncResult['counts'], string, string]> = [
    ['new', 'kmySync.counts.new', 'kmySync.counts.newDetail'],
    ['updated', 'kmySync.counts.updated', 'kmySync.counts.updatedDetail'],
    ['unchanged', 'kmySync.counts.unchanged', 'kmySync.counts.unchangedDetail'],
    ['conflicts', 'kmySync.counts.conflicts', 'kmySync.counts.conflictsDetail'],
    [
      'deletedInKmy',
      'kmySync.counts.deletedInKmy',
      'kmySync.counts.deletedInKmyDetail',
    ],
  ];

  return (
    <section
      className="mb-6"
      aria-label={t(variant === 'result' ? 'kmySync.resultHeading' : 'kmySync.heading')}
    >
      <h3 className="text-sm font-semibold text-foreground mb-2">
        {t(variant === 'result' ? 'kmySync.resultHeading' : 'kmySync.heading')}
      </h3>
      {variant === 'preview' && (
        <p className="mb-3 text-sm text-muted-foreground">{notice}</p>
      )}

      {variant === 'preview' && sync.needsStartFresh && (
        <div
          role="group"
          aria-label={t('kmySync.choiceLabel')}
          className="mb-4 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg"
        >
          <p className="text-sm text-amber-800 dark:text-amber-300 mb-2">
            {t('kmySync.previousImportWithoutKeys')}
          </p>
          <p className="text-sm font-medium text-foreground mb-1">
            {t('kmySync.choiceLabel')}
          </p>
          <label className="flex items-start gap-2 cursor-pointer text-sm text-foreground">
            <input
              type="radio"
              name="kmy-sync-start"
              checked={choice === 'startFresh'}
              onChange={() => choose('startFresh')}
              className="mt-0.5"
            />
            <span>{t('kmySync.choiceStartFresh')}</span>
          </label>
          <label className="mt-1 flex items-start gap-2 cursor-pointer text-sm text-foreground">
            <input
              type="radio"
              name="kmy-sync-start"
              checked={choice === 'alongside'}
              onChange={() => choose('alongside')}
              className="mt-0.5"
            />
            <span>{t('kmySync.choiceAlongside')}</span>
          </label>
          {choice === null && (
            <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">
              {t('kmySync.chooseFirst')}
            </p>
          )}
        </div>
      )}

      {(sync.mode === 'sync' || variant === 'result') && (
        <div className="mb-4 grid grid-cols-2 sm:grid-cols-5 gap-3">
          {tiles.map(([key, label, detail]) => (
            <div
              key={key}
              className="bg-card border border-border rounded-lg px-3 py-2"
            >
              <div className="text-xs uppercase tracking-wide text-muted-foreground">
                {t(label)}
              </div>
              <div className="text-lg font-semibold text-foreground">
                {formatNumber(sync.counts[key], 0)}
              </div>
              <div className="text-xs text-muted-foreground">{t(detail)}</div>
            </div>
          ))}
        </div>
      )}

      <RowList
        heading={t('kmySync.conflictsHeading')}
        explainer={t('kmySync.conflictsExplainer')}
        rows={sync.conflicts}
        total={sync.counts.conflicts}
      />
      <RowList
        heading={t('kmySync.deletedHeading')}
        explainer={t('kmySync.deletedExplainer')}
        rows={sync.deletedInKmy}
        total={sync.counts.deletedInKmy}
      />

      {sync.openingBalanceDiffers.length > 0 && (
        <div className="mb-4">
          <h4 className="text-sm font-semibold text-foreground mb-1">
            {t('kmySync.openingBalancesHeading')}
          </h4>
          <ul className="list-disc pl-5 text-sm text-muted-foreground">
            {sync.openingBalanceDiffers.map((line) => (
              <li key={line.accountName}>
                {t('kmySync.openingBalance', {
                  account: line.accountName,
                  kmyAmount: formatCurrency(line.kmyAmount, line.currencyCode),
                  monizeAmount: formatCurrency(
                    line.monizeAmount,
                    line.currencyCode,
                  ),
                })}
              </li>
            ))}
          </ul>
        </div>
      )}

      {sync.schedulesBehind.length > 0 && (
        <div className="mb-4">
          <h4 className="text-sm font-semibold text-foreground mb-1">
            {t('kmySync.schedulesHeading')}
          </h4>
          <ul className="list-disc pl-5 text-sm text-muted-foreground">
            {sync.schedulesBehind.map((line) => (
              <li key={`${line.name}-${line.monizeNextDueDate}`}>
                {t('kmySync.scheduleBehind', {
                  name: line.name,
                  kmyDate: formatDate(line.kmyNextDueDate),
                  monizeDate: formatDate(line.monizeNextDueDate),
                })}
              </li>
            ))}
          </ul>
        </div>
      )}

      {variant === 'result' &&
        (sync.counts.conflicts > 0 || sync.counts.deletedInKmy > 0) && (
          <p className="text-sm text-muted-foreground">
            {t('kmySync.verificationNote')}
          </p>
        )}
    </section>
  );
}

function RowList({
  heading,
  explainer,
  rows,
  total,
}: {
  heading: string;
  explainer: string;
  rows: KmySyncRowSummary[];
  total: number;
}) {
  const t = useTranslations('import');
  const { formatDate } = useDateFormat();
  const { formatCurrency, formatNumber } = useNumberFormat();
  if (rows.length === 0) {
    return null;
  }
  return (
    <div className="mb-4">
      <h4 className="text-sm font-semibold text-foreground mb-1">{heading}</h4>
      <p className="text-xs text-muted-foreground mb-2">{explainer}</p>
      <div className="bg-card border border-border rounded-lg overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-border">
              <Th className="px-3 py-2">{t('kmySync.table.date')}</Th>
              <Th className="px-3 py-2">{t('kmySync.table.account')}</Th>
              <Th className="px-3 py-2">{t('kmySync.table.payee')}</Th>
              <Th align="right" className="px-3 py-2">
                {t('kmySync.table.monize')}
              </Th>
              <Th className="px-3 py-2">{t('kmySync.table.kmy')}</Th>
              <Th className="px-3 py-2">{t('kmySync.table.reason')}</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row, index) => (
              <tr key={`${row.date}-${row.accountName}-${index}`}>
                <td className="px-3 py-2 whitespace-nowrap">
                  {row.date ? formatDate(row.date) : ''}
                </td>
                <td className="px-3 py-2">{row.accountName}</td>
                <td className="px-3 py-2">{row.payeeName ?? ''}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap">
                  {row.amount !== null
                    ? formatCurrency(row.amount, row.currencyCode)
                    : ''}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {row.kmyDate !== null && row.kmyAmount !== null
                    ? t('kmySync.kmyNow', {
                        date: formatDate(row.kmyDate),
                        amount: formatCurrency(row.kmyAmount, row.currencyCode),
                      })
                    : ''}
                </td>
                <td className="px-3 py-2">{t(`kmySync.reason.${row.reason}`)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total > rows.length && (
        <p className="mt-1 text-xs text-muted-foreground">
          {t('kmySync.listTruncated', {
            shown: formatNumber(rows.length, 0),
            total: formatNumber(total, 0),
          })}
        </p>
      )}
    </div>
  );
}
