'use client';

import { useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { InfoTooltip } from '@/components/ui/InfoTooltip';
import { ACTION_LABEL_KEYS } from '@/components/securities/detail/bond-labels';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { scheduledTransactionsApi } from '@/lib/scheduled-transactions';
import { nextOccurrenceDueDate } from '@/lib/scheduled-effective-amount';
import {
  nextOccurrenceSplit,
  priceLoanSplitLines,
  type OccurrenceSplitLine,
} from '@/lib/scheduled-split-lines';
import { transferDirection } from '@/lib/transfer-label';
import { createLogger } from '@/lib/logger';
import type { LoanOccurrencesProjection, ScheduledTransaction } from '@/types/scheduled-transaction';
import { useLoanOccurrenceMissingText } from './useLoanOccurrenceMissingText';

const logger = createLogger('ScheduledSplitTooltip');

type LoanAnswer =
  | { key: string; state: 'loading' }
  | { key: string; state: 'failed' }
  | { key: string; state: 'ready'; projection: LoanOccurrencesProjection };

interface ScheduledSplitTooltipProps {
  transaction: ScheduledTransaction;
  /** The Split badge, which the reader hovers, focuses or taps. */
  badge: ReactNode;
  /** "Parent: Child" per category id (`buildCategoryLabelMap`). */
  categoryLabelMap?: Map<string, string>;
  /** Account name per id, for an override line that carries only the id. */
  accountNameMap?: Map<string, string>;
}

/**
 * The Bills list's Split badge, opening the lines its next occurrence would
 * post, one per row, each with its amount in the schedule's currency: an
 * override's own lines when it has them, else the schedule's
 * (`nextOccurrenceSplit`). A loan bill's principal and interest change with
 * every payment (INV-LOAN-009), so its figures are asked of the server's
 * loan projection when the tooltip first opens, never read off the template.
 */
export function ScheduledSplitTooltip({
  transaction,
  badge,
  categoryLabelMap,
  accountNameMap,
}: ScheduledSplitTooltipProps) {
  const t = useTranslations('scheduledTransactions');
  const tTransactions = useTranslations('transactions');
  const tInv = useTranslations('investments');
  const { formatCurrency } = useNumberFormat();
  const missingText = useLoanOccurrenceMissingText();
  const split = nextOccurrenceSplit(transaction);

  // The answer belongs to the occurrence it was asked for: a posted payment
  // moves the due date, an edit the revision, and either asks again.
  const loanKey =
    split.kind === 'lines' && split.loanPricing
      ? `${transaction.id}:${nextOccurrenceDueDate(transaction)}:${transaction.updatedAt}`
      : null;
  const [loan, setLoan] = useState<LoanAnswer | null>(null);
  const inFlight = useRef<string | null>(null);
  const current = loan && loan.key === loanKey ? loan : null;

  const requestLoan = () => {
    if (!loanKey || inFlight.current === loanKey) return;
    // A failed request is asked again on the next opening; an answer is kept.
    if (current && current.state !== 'failed') return;
    const key = loanKey;
    inFlight.current = key;
    setLoan({ key, state: 'loading' });
    scheduledTransactionsApi
      .getLoanOccurrences(transaction.id, 1)
      .then((projection) => setLoan({ key, state: 'ready', projection }))
      .catch((error) => {
        logger.error('Failed to load the loan occurrence:', error);
        setLoan({ key, state: 'failed' });
      })
      .finally(() => {
        if (inFlight.current === key) inFlight.current = null;
      });
  };

  const currency = transaction.currencyCode;

  const labelOf = (line: OccurrenceSplitLine): string => {
    if (line.transferAccountId) {
      const name =
        accountNameMap?.get(line.transferAccountId) ??
        line.transferAccountName ??
        transaction.splits?.find((s) => s.transferAccountId === line.transferAccountId)
          ?.transferAccount?.name ??
        null;
      if (!name) return t('form.tabs.transfer');
      // A line's own sign says which way its money moves, as on the register.
      return transferDirection(line.amount ?? transaction.amount) === 'to'
        ? `→ ${name}`
        : `${name} →`;
    }
    if (line.investmentAction) {
      const key = ACTION_LABEL_KEYS[line.investmentAction];
      const action =
        key === undefined ? line.investmentAction : tInv(`transactionList.${key}`);
      return line.securityLabel
        ? t('list.splitTooltip.investment', { action, security: line.securityLabel })
        : action;
    }
    return (
      (line.categoryId ? (categoryLabelMap?.get(line.categoryId) ?? line.categoryName) : null) ||
      tTransactions('list.row.uncategorized')
    );
  };

  const rowOf = (line: OccurrenceSplitLine, amountText: string): string => {
    const args = { label: labelOf(line), amount: amountText };
    return line.memo
      ? t('list.splitTooltip.lineMemo', { ...args, memo: line.memo })
      : t('list.splitTooltip.line', args);
  };

  const amountText = (line: OccurrenceSplitLine): string =>
    line.amount !== null
      ? formatCurrency(line.amount, currency)
      : line.amountUnknown === 'fx'
        ? t('list.splitTooltip.amountAtPosting')
        : t('list.splitTooltip.amountUnknown');

  let text: string;
  if (split.kind === 'unsplit') {
    text = t('list.splitTooltip.unsplit');
  } else {
    const heading = t('list.splitTooltip.heading', { count: split.lines.length });
    let rows: string[];
    let notes: string[] = [];
    if (!split.loanPricing) {
      rows = split.lines.map((line) => rowOf(line, amountText(line)));
    } else if (!current || current.state === 'loading') {
      rows = split.lines.map((line) => rowOf(line, t('list.splitTooltip.amountPending')));
      notes = [t('list.splitTooltip.loanLoading')];
    } else if (current.state === 'failed') {
      rows = split.lines.map((line) => rowOf(line, t('list.splitTooltip.amountUnknown')));
      notes = [t('list.splitTooltip.loanFailed')];
    } else {
      const pricing = priceLoanSplitLines(transaction, split.lines, current.projection);
      if (pricing.status === 'stored') {
        rows = split.lines.map((line) => rowOf(line, amountText(line)));
      } else if (pricing.status === 'priced') {
        rows = pricing.lines.map((line) => rowOf(line, amountText(line)));
        notes = [
          t('list.splitTooltip.loanPayment', { amount: formatCurrency(pricing.amount, currency) }),
        ];
      } else {
        rows = split.lines.map((line) => rowOf(line, t('list.splitTooltip.amountUnknown')));
        notes = [t('list.splitTooltip.loanUnknown', { reason: missingText(pricing.missing) })];
      }
    }
    text = [heading, ...rows, ...notes].join('\n');
  }

  return (
    <InfoTooltip
      usePortal
      multiline
      trigger={badge}
      text={text}
      onOpen={loanKey ? requestLoan : undefined}
    />
  );
}
