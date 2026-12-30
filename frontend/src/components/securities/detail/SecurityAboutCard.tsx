'use client';

import Link from 'next/link';
import { CARD_CLASS } from '@/components/ui/Card';
import { useTranslations } from 'next-intl';
import { KeyValueList, type KeyValueRow } from '@/components/ui/KeyValueList';
import { externalUrlLabel, toSafeExternalUrl } from '@/lib/external-url';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { isGicSecurityType } from '@/lib/term-deposit';
import type { Security } from '@/types/investment';

interface SecurityAboutCardProps {
  security: Security;
  /**
   * The security an option is on, resolved from the person's securities by the
   * page. Absent while that list loads or when the option names none; the row
   * is then left out rather than showing an id.
   */
  underlying?: Pick<Security, 'id' | 'symbol' | 'name'> | null;
}

/**
 * What the instrument is, in prose plus the classification fields.
 *
 * Website and IR website are real fields now (migration 120). Yahoo fills the
 * first one in for shares; nobody publishes an investor-relations address, so
 * that one is typed by hand. Either way an unset field drops its row rather than
 * showing a placeholder.
 */
export function SecurityAboutCard({ security, underlying }: SecurityAboutCardProps) {
  const t = useTranslations('securityDetail');
  // The terms are worded once, by the form that sets them.
  const ts = useTranslations('securities');
  const { formatCurrency, formatNumber, formatPercentTrimmed } = useNumberFormat();
  const { formatDate } = useDateFormat();

  const countries = security.countryWeightings
    ?.map((entry) => entry.name)
    .filter(Boolean)
    .join(', ');

  /**
   * An address as a link, or null so `KeyValueList` drops the row. The stored
   * value is always absolute http(s) -- the backend normalises it -- so this
   * does not have to guess a scheme, and it still checks: the row is data, and a
   * link built from an unchecked string is a link that can run something.
   */
  const link = (raw: string | null) => {
    const url = toSafeExternalUrl(raw);
    if (!url) return null;
    const label = externalUrlLabel(url);
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        title={url}
        className="text-blue-600 hover:underline dark:text-blue-400"
      >
        {label}
      </a>
    );
  };

  const isOption = security.securityType === 'OPTION' || security.securityType === 'EMPLOYEE_OPTION';
  const isEmployeeOption = security.securityType === 'EMPLOYEE_OPTION';
  // Option facts lead the list; each drops its row when the value is unknown.
  const optionRows: KeyValueRow[] = isOption
    ? [
        {
          key: 'underlying',
          label: t('about.option.underlying'),
          value: underlying ? (
            <Link
              href={`/securities/${underlying.id}`}
              title={underlying.name}
              className="text-blue-600 hover:underline dark:text-blue-400"
            >
              {underlying.symbol}
            </Link>
          ) : null,
        },
        {
          key: 'optionRight',
          label: t('about.option.right'),
          value:
            security.optionRight === 'CALL'
              ? t('about.option.call')
              : security.optionRight === 'PUT'
                ? t('about.option.put')
                : null,
        },
        {
          key: 'strike',
          label: t('about.option.strike'),
          value:
            security.strikePrice == null
              ? null
              : formatCurrency(Number(security.strikePrice), security.currencyCode, 4),
        },
        {
          key: 'expiration',
          label: t('about.option.expiration'),
          value: security.expirationDate ? formatDate(security.expirationDate) : null,
        },
        {
          key: 'contractSize',
          label: t('about.option.contractSize'),
          value: security.contractSize == null ? null : formatNumber(Number(security.contractSize), 0),
        },
        ...(isEmployeeOption
          ? [
              {
                key: 'grantDate',
                label: t('about.option.grantDate'),
                value: security.grantDate ? formatDate(security.grantDate) : null,
              },
              {
                key: 'taxKind',
                label: t('about.option.taxKind'),
                value:
                  security.optionTaxKind === 'ISO'
                    ? t('about.option.iso')
                    : security.optionTaxKind === 'NSO'
                      ? t('about.option.nso')
                      : null,
              },
            ]
          : []),
      ]
    : [];

  const terms = isGicSecurityType(security.securityType) ? security.termDeposit : null;
  // A term the contract does not state drops its row.
  const termRows: KeyValueRow[] = terms
    ? [
        {
          key: 'annualRate',
          label: ts('form.gic.annualRate'),
          value: terms.annualRate == null ? null : formatPercentTrimmed(Number(terms.annualRate)),
        },
        {
          key: 'issueDate',
          label: ts('form.gic.issueDate'),
          value: terms.issueDate ? formatDate(terms.issueDate) : null,
        },
        {
          key: 'maturityDate',
          label: ts('form.gic.maturityDate'),
          value: terms.maturityDate ? formatDate(terms.maturityDate) : null,
        },
        {
          key: 'paymentFrequency',
          label: ts('form.gic.paymentFrequency'),
          value: terms.paymentFrequency
            ? ts(`form.gic.paymentFrequencies.${terms.paymentFrequency}`)
            : null,
        },
        {
          key: 'paymentDay',
          label: ts('form.gic.paymentDay'),
          value: terms.paymentDay ? ts(`form.gic.paymentDays.${terms.paymentDay}`) : null,
        },
        {
          key: 'compounding',
          label: ts('form.gic.compounding'),
          value: terms.compounding ? ts(`form.gic.compoundings.${terms.compounding}`) : null,
        },
        {
          key: 'dayCount',
          label: ts('form.gic.dayCount'),
          value: terms.dayCount ? ts(`form.gic.dayCounts.${terms.dayCount}`) : null,
        },
        {
          key: 'contractNumber',
          label: ts('form.gic.contractNumber'),
          value: terms.contractNumber,
        },
      ]
    : [];

  const rows: KeyValueRow[] = [
    ...optionRows,
    ...termRows,
    { key: 'sector', label: t('about.sector'), value: security.sector },
    { key: 'industry', label: t('about.industry'), value: security.industry },
    { key: 'country', label: t('about.country'), value: countries || null },
    { key: 'website', label: t('about.website'), value: link(security.website) },
    {
      key: 'irWebsite',
      label: t('about.irWebsite'),
      value: link(security.irWebsite),
    },
    {
      key: 'tags',
      label: t('about.tags'),
      value:
        security.tags && security.tags.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {security.tags.map((tag) => (
              <span
                key={tag.id}
                className="inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium"
                style={{
                  backgroundColor: tag.color ? `${tag.color}20` : '#9ca3af20',
                  color: tag.color || '#6b7280',
                }}
              >
                {tag.name}
              </span>
            ))}
          </div>
        ) : null,
    },
  ];

  return (
    <div className={`${CARD_CLASS} flex h-full flex-col p-4`}>
      <h3 className="mb-3 text-lg font-semibold text-gray-900 dark:text-gray-100">
        {t('about.title')}
      </h3>
      <p
        className={`text-sm ${
          security.description
            ? 'text-gray-700 dark:text-gray-300'
            : 'text-gray-500 dark:text-gray-400'
        }`}
      >
        {security.description || t('about.noDescription')}
      </p>
      <KeyValueList rows={rows} variant="pairs" className="mt-4" />
    </div>
  );
}
