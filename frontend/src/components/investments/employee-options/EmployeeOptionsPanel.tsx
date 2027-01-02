'use client';

import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { HelpLink } from '@/components/help/HelpLink';
import { TABLE_BODY_CLASS } from '@/components/ui/Table';
import { UnknownAmount } from '@/components/ui/UnknownAmount';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { EmployeeOptionGrantSummary } from '@/types/employee-options';

/**
 * True when the grant is in another currency than its company stock, which
 * the server refuses to value or exercise.
 */
function isCurrencyMismatch(grant: EmployeeOptionGrantSummary): boolean {
  if (grant.missingReason === 'CURRENCY_MISMATCH') return true;
  const stockCurrency = grant.underlying?.currencyCode;
  return stockCurrency !== undefined && stockCurrency !== grant.currencyCode;
}

/** Why a grant cannot be exercised now, or null when it can. */
export function exerciseBlockedReason(
  grant: EmployeeOptionGrantSummary,
  asOf: string,
): 'expired' | 'noTerms' | 'currencyMismatch' | 'noneVested' | null {
  if (grant.expirationDate !== null && grant.expirationDate < asOf) return 'expired';
  if (grant.strikePrice === null || grant.underlying === null) return 'noTerms';
  if (isCurrencyMismatch(grant)) return 'currencyMismatch';
  if (!(grant.vestedOutstanding > 0)) return 'noneVested';
  return null;
}

interface EmployeeOptionsPanelProps {
  grants: EmployeeOptionGrantSummary[];
  /** The day the summary was worked out for. */
  asOf: string;
  onAddGrant: () => void;
  onExercise: (grant: EmployeeOptionGrantSummary) => void;
}

/**
 * The employee option grants and what they are worth on paper
 * (docs/specs/stock-options.md, 3.3, 6.4 and 11). Counts are always shown; a
 * value that cannot be worked out is shown as unknown with the reason, never as
 * zero. There is no total across grants (they can differ in currency), and
 * nothing here is in net worth or the portfolio's value.
 */
export function EmployeeOptionsPanel({ grants, asOf, onAddGrant, onExercise }: EmployeeOptionsPanelProps) {
  const t = useTranslations('investments.employeeOptions');
  const tHelp = useTranslations('help');
  return (
    <Card as="section" aria-label={t('panel.title')} padding="md" data-testid="employee-options-panel">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{t('panel.title')}</h3>
        <Button type="button" size="sm" variant="outline" onClick={onAddGrant}>
          {t('panel.addGrant')}
        </Button>
      </div>
      <p className="mb-4 text-xs text-gray-500 dark:text-gray-400">
        {t('panel.caption')}{' '}
        <HelpLink link="employeeOptions" className="text-blue-600 hover:underline dark:text-blue-400">
          {tHelp('learnMore')}
        </HelpLink>
      </p>
      <div className={TABLE_BODY_CLASS}>
        {grants.map((grant) => (
          <GrantBlock
            key={`${grant.securityId}-${grant.accountId}`}
            grant={grant}
            asOf={asOf}
            onExercise={onExercise}
          />
        ))}
      </div>
    </Card>
  );
}

function GrantBlock({
  grant,
  asOf,
  onExercise,
}: {
  grant: EmployeeOptionGrantSummary;
  asOf: string;
  onExercise: (grant: EmployeeOptionGrantSummary) => void;
}) {
  const t = useTranslations('investments.employeeOptions');
  const { formatCurrency, formatShareQuantity } = useNumberFormat();
  const { formatDate } = useDateFormat();
  const money = (amount: number) => formatCurrency(amount, grant.currencyCode);
  // The stock's price is in the stock's currency, never the grant's.
  const stockCurrency = grant.underlying?.currencyCode ?? grant.currencyCode;
  const blocked = exerciseBlockedReason(grant, asOf);
  const currencyArgs = {
    symbol: grant.symbol,
    currency: grant.currencyCode,
    stockSymbol: grant.underlying?.symbol ?? '',
    stockCurrency,
  };
  const blockedText = blocked ? t(`panel.exerciseBlocked.${blocked}`, currencyArgs) : undefined;

  // Why the value is unknown: names the underlying, or says what to link.
  const missing =
    grant.missingReason === 'NO_UNDERLYING'
      ? t('panel.noUnderlying')
      : grant.missingReason === 'CURRENCY_MISMATCH' || blocked === 'currencyMismatch'
        ? t('panel.currencyMismatch', currencyArgs)
        : grant.missingReason === 'NO_PRICE'
          ? t('panel.noPrice', { underlying: grant.underlying?.symbol ?? '' })
          : grant.missingReason === 'NO_STRIKE'
            ? t('panel.noStrike')
            : null;

  const valueOf = (amount: number | null) =>
    amount === null ? <UnknownAmount reasonText={missing ?? t('panel.unknownValue')} /> : money(amount);

  const counts: Array<[string, number]> = [
    ['granted', grant.granted],
    ['vested', grant.vested],
    ['exercised', grant.exercised],
    ['expired', grant.expired],
    ['outstanding', grant.outstanding],
    ['vestedOutstanding', grant.vestedOutstanding],
    ['unvested', grant.unvested],
  ];

  return (
    <article className="@container py-4 first:pt-0 last:pb-0" data-testid="employee-option-grant">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="font-medium text-gray-900 dark:text-gray-100">{grant.name}</h4>
            {grant.taxKind && <Badge variant="blue">{t(`taxKind.${grant.taxKind}`)}</Badge>}
          </div>
          <p className="flex flex-wrap gap-x-3 text-xs text-gray-500 dark:text-gray-400">
            {grant.underlying && <span>{t('panel.underlying', { symbol: grant.underlying.symbol })}</span>}
            {grant.strikePrice !== null && (
              <span>{t('panel.strike', { amount: money(grant.strikePrice) })}</span>
            )}
            {grant.expirationDate && (
              <span>{t('panel.expires', { date: formatDate(grant.expirationDate) })}</span>
            )}
            <span>{grant.accountName}</span>
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Button
            type="button"
            size="sm"
            onClick={() => onExercise(grant)}
            disabled={blocked !== null}
            title={blockedText}
            aria-label={t('panel.exerciseNamed', { name: grant.name })}
          >
            {t('panel.exercise')}
          </Button>
          {blocked && (
            <span className="text-xs text-gray-500 dark:text-gray-400" data-testid="exercise-blocked-reason">
              {blockedText}
            </span>
          )}
        </div>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm @min-[36rem]:grid-cols-4 @min-[48rem]:grid-cols-7">
        {counts.map(([key, value]) => (
          <div key={key}>
            <dt className="text-xs text-gray-500 dark:text-gray-400">{t(`panel.counts.${key}`)}</dt>
            <dd className="font-medium text-gray-900 dark:text-gray-100" data-testid={`count-${key}`}>
              {formatShareQuantity(value)}
            </dd>
          </div>
        ))}
      </dl>

      <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 text-sm @min-[36rem]:grid-cols-2 @min-[56rem]:grid-cols-4">
        <div>
          <dt className="text-xs text-gray-500 dark:text-gray-400">{t('panel.nextVest')}</dt>
          <dd className="font-medium text-gray-900 dark:text-gray-100" data-testid="next-vest">
            {grant.nextVest
              ? t('panel.nextVestValue', {
                  date: formatDate(grant.nextVest.date),
                  quantity: formatShareQuantity(grant.nextVest.quantity),
                })
              : t('panel.noNextVest')}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-gray-500 dark:text-gray-400">{t('panel.underlyingPrice')}</dt>
          <dd className="font-medium text-gray-900 dark:text-gray-100" data-testid="underlying-price">
            {grant.underlyingPrice !== null && grant.underlyingPriceDate
              ? t('panel.priceOn', {
                  amount: formatCurrency(grant.underlyingPrice, stockCurrency),
                  date: formatDate(grant.underlyingPriceDate),
                })
              : valueOf(null)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-gray-500 dark:text-gray-400">{t('panel.vestedValue')}</dt>
          <dd className="font-medium text-gray-900 dark:text-gray-100" data-testid="vested-value">
            {valueOf(grant.vestedIntrinsicValue)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-gray-500 dark:text-gray-400">{t('panel.unvestedValue')}</dt>
          <dd className="font-medium text-gray-900 dark:text-gray-100" data-testid="unvested-value">
            {valueOf(grant.unvestedIntrinsicValue)}
          </dd>
        </div>
      </dl>

      {missing && (
        <p className="mt-2 text-xs text-amber-700 dark:text-amber-400" data-testid="employee-option-missing">
          {missing}
        </p>
      )}
    </article>
  );
}
