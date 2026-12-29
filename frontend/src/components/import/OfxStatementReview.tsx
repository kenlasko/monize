'use client';

import { useTranslations } from 'next-intl';
import type { ImportFileData } from '@/app/import/import-utils';
import type { Account } from '@/types/account';
import { OfxStatementDetails } from './OfxStatementAccount';

interface OfxStatementReviewProps {
  file: ImportFileData;
  account: Account | undefined;
  className?: string;
}

/**
 * An OFX statement in the review step: whose account it is, the days it
 * covers, and that its account will be remembered. The account step may have
 * been skipped, so what could not be checked is said here too.
 */
export function OfxStatementReview({ file, account, className }: OfxStatementReviewProps) {
  const t = useTranslations('import');
  const source = file.ofx;
  if (!source) return null;
  const { start, end } = file.parsedData.dateRange;
  return (
    <div className={className}>
      {start && (
        <p>
          <strong>{t('selectAccount.dateRangeLabel')}</strong>{' '}
          {t('selectAccount.dateRange', { start, end })}
        </p>
      )}
      <OfxStatementDetails source={source} />
      {source.currencyCode === null && (
        <p className="text-amber-800 dark:text-amber-300">{t('ofxStatement.currencyNotChecked')}</p>
      )}
      {account && source.accountMasked && source.sourceKey !== null && source.rememberAccount && (
        <p>
          {t('ofxStatement.willRemember', { account: account.name, masked: source.accountMasked })}
        </p>
      )}
    </div>
  );
}
