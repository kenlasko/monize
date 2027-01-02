'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { PendingAction } from '@/types/ai';
import { bankRowCard } from '@/components/ai/bank-row-card-text';
import { splitTagChangeText } from '@/components/ai/split-tag-change-text';
import { foreignEntryText } from '@/components/ai/foreign-entry-text';
import { mergeMovesText } from '@/components/ai/payee-edit-text';
import { referenceDataCard } from '@/components/ai/reference-data-card';
import { tagCardRows } from '@/components/ai/tag-card-text';
import { FX_RATE_DISPLAY_DECIMALS } from '@/lib/format';
import { signedAmount } from '@/lib/basis-adjustment';
import { tradeQuantityText } from '@/lib/split-ratio';
import { formatPhoneForDisplay } from '@/lib/phone-number';
import { RuleEffectsLines } from '@/components/ai/RuleEffectsLines';
import {
  reconciledLegAccounts,
  removesTransferLegs,
  unsplitCashLegLineText,
} from '@/components/transactions/unsplit-cash-leg-line';

interface TransactionConfirmationCardProps {
  action: PendingAction;
  onConfirm: () => void;
  onCancel: () => void;
  /** Replaces the footer's "Cancel" where the host's negative answer means something else (the review inbox's "Dismiss"). */
  cancelLabel?: string;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 text-sm">
      <span className="text-gray-500 dark:text-gray-400">{label}</span>
      <span className="text-gray-900 dark:text-gray-100 text-right break-words whitespace-pre-line">
        {value}
      </span>
    </div>
  );
}

export function TransactionConfirmationCard({
  action,
  onConfirm,
  onCancel,
  cancelLabel,
}: TransactionConfirmationCardProps) {
  const t = useTranslations('ai');
  // The un-split card lists its lines in the words the app's dialog uses.
  const tTx = useTranslations('transactions');
  const { formatCurrency, formatCurrencyPrecise, formatQuantity, formatBytes, formatNumber, formatPercentTrimmed } =
    useNumberFormat();
  const { formatDate } = useDateFormat();
  const { preview, type, status } = action;
  const redemptionSplit = preview.bondRedemptionSplit ?? null;

  // Create, update, and delete share the same field layout per domain (cash vs
  // investment); only the title and success copy differ.
  const isCashTxType =
    type === 'create_transaction' ||
    type === 'update_transaction' ||
    type === 'delete_transaction';
  const isInvestmentTxType =
    type === 'create_investment_transaction' ||
    type === 'update_investment_transaction' ||
    type === 'delete_investment_transaction';
  const isTransferType =
    type === 'create_transfer' || type === 'update_transfer';

  const titleByType: Partial<Record<typeof type, string>> = {
    create_transaction: t('confirmAction.createTransactionTitle'),
    update_transaction: t('confirmAction.updateTransactionTitle'),
    delete_transaction: t('confirmAction.deleteTransactionTitle'),
    delete_cash_leg_splits: t('confirmAction.unsplitCashLegTitle'),
    categorize_transaction: t('confirmAction.categorizeTitle'),
    create_investment_transaction: t(
      'confirmAction.createInvestmentTransactionTitle',
    ),
    update_investment_transaction: t(
      'confirmAction.updateInvestmentTransactionTitle',
    ),
    delete_investment_transaction: t(
      'confirmAction.deleteInvestmentTransactionTitle',
    ),
    create_security: t('confirmAction.createSecurityTitle'),
    update_security: t('confirmAction.updateSecurityTitle'),
    delete_security: t('confirmAction.deleteSecurityTitle'),
    create_payee: t('confirmAction.createPayeeTitle'),
    update_payee: t('confirmAction.updatePayeeTitle'),
    delete_payee: t('confirmAction.deletePayeeTitle'),
    merge_payee: t('confirmAction.mergePayeeTitle'),
    create_transfer: t('confirmAction.createTransferTitle'),
    update_transfer: t('confirmAction.updateTransferTitle'),
    create_tag: t('confirmAction.createTagTitle'),
    update_tag: t('confirmAction.updateTagTitle'),
    delete_tag: t('confirmAction.deleteTagTitle'),
  };
  // The affected record's home, surfaced as a "view" link on success. For
  // list-backed destinations we deep-link to the created/edited record
  // (?highlight=<id>) so the list flashes and scrolls to it; without a result
  // id we fall back to the plain list.
  const highlightHref = (base: string) =>
    action.resultId ? `${base}?highlight=${action.resultId}` : base;
  // Tax forms and categories: title, rows, message and link from one helper.
  const refCard =
    type === 'decide_bank_row'
      ? bankRowCard(preview, { t, tTx, formatCurrency, formatDate })
      : referenceDataCard(type, preview, { t, formatPercent: formatPercentTrimmed }, highlightHref);
  const title = refCard?.title ?? titleByType[type] ?? t('confirmAction.unknownTitle');

  const none = t('confirmAction.none');
  const rows: Array<{ label: string; value: string }> = [];
  // The tags an edit adds (a name the user has no tag for yet is marked new)
  // and removes; the transaction keeps every other tag it carries.
  const pushTagChange = () => {
    if (preview.tagNames && preview.tagNames.length > 0)
      rows.push({
        label: t('confirmAction.addTags'),
        value: preview.tagNames
          .map((name) =>
            preview.newTagNames?.includes(name) ? `${name} ${t('confirmAction.newTag')}` : name,
          )
          .join(', '),
      });
    if (preview.removeTagNames && preview.removeTagNames.length > 0)
      rows.push({
        label: t('confirmAction.removeTags'),
        value: preview.removeTagNames.join(', '),
      });
    // The tags an edit changes on existing split lines, one row per line; the
    // lines' amounts, categories and other tags stay.
    preview.splitTagChanges?.forEach((line, i) => {
      rows.push({
        label: i === 0 ? t('confirmAction.splitLineTagChanges') : '',
        value: splitTagChangeText(line, t, (amount) =>
          formatCurrency(amount, preview.currencyCode),
        ),
      });
    });
  };

  if (isCashTxType) {
    if (preview.accountName)
      rows.push({ label: t('confirmAction.account'), value: preview.accountName });
    if (preview.amount !== undefined)
      rows.push({
        label: t('confirmAction.amount'),
        value: formatCurrency(preview.amount, preview.currencyCode),
      });
    // Entered in another currency: what was paid, and the rate the commit
    // uses with where it came from.
    const foreignEntry = foreignEntryText(preview, preview.currencyCode, t, {
      currency: formatCurrency,
      rate: (rate) => formatNumber(rate, FX_RATE_DISPLAY_DECIMALS),
    });
    if (foreignEntry && 'cleared' in foreignEntry)
      rows.push({
        label: t('confirmAction.fxPaid'),
        value: t('confirmAction.fxCleared'),
      });
    else if (foreignEntry) {
      rows.push({ label: t('confirmAction.fxPaid'), value: foreignEntry.paid });
      if (foreignEntry.rate)
        rows.push({ label: t('confirmAction.fxRate'), value: foreignEntry.rate });
    }
    if (preview.transactionDate)
      rows.push({ label: t('confirmAction.date'), value: preview.transactionDate });
    rows.push({
      label: t('confirmAction.payee'),
      value: preview.payeeName
        ? preview.payeeWillBeCreated
          ? `${preview.payeeName} ${t('confirmAction.newPayee')}`
          : preview.payeeName
        : none,
    });
    // A split transaction shows its per-category breakdown in place of the
    // single category row.
    if (preview.splits && preview.splits.length > 0) {
      preview.splits.forEach((split, i) => {
        const label =
          i === 0 ? t('confirmAction.splits') : '';
        // A category the AI chose is said beside it, so it is read as a suggestion.
        const category =
          (split.categoryName || none) +
          (split.categorySource === 'ai' ? ` (${t('confirmAction.aiCategory')})` : '');
        const line = split.memo
          ? `${category}: ${formatCurrency(split.amount, preview.currencyCode)} (${split.memo})`
          : `${category}: ${formatCurrency(split.amount, preview.currencyCode)}`;
        rows.push({
          label,
          value:
            split.tagNames && split.tagNames.length > 0
              ? `${line} · ${t('confirmAction.splitLineTags', { tags: split.tagNames.join(', ') })}`
              : line,
        });
      });
    } else {
      rows.push({
        label: t('confirmAction.category'),
        value:
          (preview.categoryName || none) +
          (preview.categoryName && preview.categorySource === 'ai' ? ` (${t('confirmAction.aiCategory')})` : ''),
      });
    }
    if (preview.description)
      rows.push({
        label: t('confirmAction.description'),
        value: preview.description,
      });
    // The reference number the approval sets (an email receipt's order number).
    if (preview.referenceNumber)
      rows.push({
        label: t('confirmAction.referenceNumber'),
        value: preview.referenceNumber,
      });
    pushTagChange();
    // Files the approval will save as transaction attachments.
    if (preview.attachments && preview.attachments.length > 0) {
      preview.attachments.forEach((attachment, i) => {
        rows.push({
          label: i === 0 ? t('confirmAction.attachments') : '',
          value: `${attachment.filename} (${formatBytes(attachment.byteSize)})`,
        });
      });
    }
  } else if (type === 'delete_cash_leg_splits') {
    if (preview.accountName)
      rows.push({ label: t('confirmAction.account'), value: preview.accountName });
    if (preview.transactionDate)
      rows.push({ label: t('confirmAction.date'), value: preview.transactionDate });
    if (preview.payeeName)
      rows.push({ label: t('confirmAction.payee'), value: preview.payeeName });
    // The amount is the trade's and stays; only the lines go.
    if (preview.amount !== undefined)
      rows.push({
        label: t('confirmAction.amount'),
        value: tTx('unsplitCashLeg.amountUnchanged', {
          amount: formatCurrency(preview.amount, preview.currencyCode),
        }),
      });
    (preview.cashLegSplitLines ?? []).forEach((line, i) => {
      rows.push({
        label: i === 0 ? tTx('unsplitCashLeg.linesRemoved') : '',
        value: unsplitCashLegLineText(line, tTx, (amount) =>
          formatCurrency(amount, preview.currencyCode),
        ),
      });
    });
  } else if (type === 'categorize_transaction') {
    if (preview.payeeName)
      rows.push({ label: t('confirmAction.payee'), value: preview.payeeName });
    if (preview.amount !== undefined)
      rows.push({
        label: t('confirmAction.amount'),
        value: formatCurrency(preview.amount, preview.currencyCode),
      });
    if (preview.transactionDate)
      rows.push({ label: t('confirmAction.date'), value: preview.transactionDate });
    rows.push({
      label: t('confirmAction.currentCategory'),
      value: preview.currentCategoryName || none,
    });
    rows.push({
      label: t('confirmAction.newCategory'),
      value: preview.newCategoryName || none,
    });
  } else if (isInvestmentTxType) {
    if (preview.accountName)
      rows.push({ label: t('confirmAction.account'), value: preview.accountName });
    if (preview.investmentAction)
      rows.push({
        label: t('confirmAction.investmentType'),
        value: t(
          `confirmAction.investmentActions.${preview.investmentAction}` as Parameters<
            typeof t
          >[0],
        ),
      });
    if (preview.transactionDate)
      rows.push({ label: t('confirmAction.date'), value: preview.transactionDate });
    if (preview.symbol)
      rows.push({
        label: t('confirmAction.security'),
        value: preview.securityName
          ? `${preview.symbol} (${preview.securityName})`
          : preview.symbol,
      });
    if (preview.bondSeriesCode)
      rows.push({
        label: t('confirmAction.bondSeries'),
        value: preview.bondSeriesCode,
      });
    // The occurrence approving marks paid, named with its due day so a
    // schedule with several open occurrences says which one.
    if (preview.scheduledName)
      rows.push({
        label: t('confirmAction.marksPaid'),
        value: preview.scheduledDueDate
          ? t('confirmAction.marksPaidDue', {
              name: preview.scheduledName,
              date: formatDate(preview.scheduledDueDate),
            })
          : preview.scheduledName,
      });
    if (preview.quantity !== undefined && preview.quantity !== null)
      rows.push({
        label: t('confirmAction.shares'),
        value: tradeQuantityText(preview.investmentAction, preview.quantity, formatQuantity),
      });
    if (preview.price !== undefined && preview.price !== null)
      rows.push({
        label: t('confirmAction.price'),
        value: formatCurrencyPrecise(preview.price, preview.securityCurrency ?? undefined),
      });
    // A cash distribution's gross comes first; its fees and taxes come off it
    // and the total below is what is deposited (docs/specs/investment-charges.md
    // section 13).
    const securityCurrency = preview.securityCurrency ?? undefined;
    const isDistribution = preview.grossAmount !== undefined && preview.grossAmount !== null;
    if (isDistribution)
      rows.push({
        label: t('confirmAction.grossAmount'),
        value: formatCurrency(preview.grossAmount as number, securityCurrency),
      });
    const chargeLines = preview.chargeLines;
    if (chargeLines && chargeLines.length > 0) {
      for (const line of chargeLines) {
        const amount = formatCurrency(line.amount, securityCurrency);
        const detail = [line.categoryName, line.memo].filter(Boolean).join(', ');
        rows.push({
          label: t(line.kind === 'TAX' ? 'confirmAction.chargeTax' : 'confirmAction.chargeFee'),
          value: detail ? t('confirmAction.chargeLineDetail', { amount, detail }) : amount,
        });
      }
      if (chargeLines.length > 1 && preview.commission !== undefined)
        rows.push({
          label: t('confirmAction.chargesTotal'),
          value: formatCurrency(preview.commission, securityCurrency),
        });
    } else if (preview.commission)
      // A card without lines (built by an earlier server), or a rebate no line
      // can state: the one figure, as before.
      rows.push({
        label: t('confirmAction.commission'),
        value: formatCurrency(preview.commission, securityCurrency),
      });
    if (preview.incomeCategoryName)
      rows.push({
        label: t('confirmAction.incomeCategory'),
        value: preview.incomeCategoryName,
      });
    if (preview.accruedInterest)
      rows.push({
        label: t('confirmAction.accruedInterest'),
        value: formatCurrency(
          preview.accruedInterest,
          preview.securityCurrency ?? undefined,
        ),
      });
    // A cost basis adjustment: the change that is stored, then what the
    // position costs before and after it.
    if (preview.basisAdjustment !== undefined)
      rows.push({
        label: t('confirmAction.costBasisChange'),
        value: signedAmount(preview.basisAdjustment, (amount) =>
          formatCurrency(amount, securityCurrency),
        ),
      });
    if (preview.costBasisBefore != null)
      rows.push({
        label: t('confirmAction.costBasisBefore'),
        value: formatCurrency(preview.costBasisBefore, securityCurrency),
      });
    if (preview.costBasisAfter != null)
      rows.push({
        label: t('confirmAction.costBasisAfter'),
        value: formatCurrency(preview.costBasisAfter, securityCurrency),
      });
    // Share-only actions (transfers, splits, share adjustments) carry no cash
    // total, so only surface it when there is one.
    // A distribution withheld in full deposits zero, which is still its net.
    if (preview.totalAmount !== undefined && (preview.totalAmount !== 0 || isDistribution))
      rows.push({
        label: t(isDistribution ? 'confirmAction.netAmount' : 'confirmAction.total'),
        value: formatCurrency(preview.totalAmount, securityCurrency),
      });
    if (
      preview.cashAccountName &&
      preview.cashAmount !== undefined &&
      preview.cashAmount !== null
    )
      rows.push({
        label: t('confirmAction.cashImpact'),
        value: `${formatCurrency(preview.cashAmount, preview.cashCurrency ?? undefined)} (${preview.cashAccountName})`,
      });
    // A bond redemption: what it pays, as returned principal and interest (a
    // fee taken out of the interest is named when there is one).
    if (redemptionSplit) {
      const currency = preview.securityCurrency ?? undefined;
      rows.push({
        label: t('confirmAction.redemptionSplit'),
        value: t('confirmAction.redemptionSplitValue', {
          principal: formatCurrency(redemptionSplit.principal, currency),
          interest: formatCurrency(redemptionSplit.interest, currency),
          payout: formatCurrency(redemptionSplit.payout, currency),
        }),
      });
      if (redemptionSplit.deduction > 0)
        rows.push({
          label: t('confirmAction.redemptionDeduction'),
          value: formatCurrency(redemptionSplit.deduction, currency),
        });
    }
    if (preview.description)
      rows.push({
        label: t('confirmAction.description'),
        value: preview.description,
      });
  } else if (isTransferType) {
    if (preview.fromAccountName)
      rows.push({
        label: t('confirmAction.fromAccount'),
        value: preview.fromAccountName,
      });
    if (preview.toAccountName)
      rows.push({
        label: t('confirmAction.toAccount'),
        value: preview.toAccountName,
      });
    if (preview.amount !== undefined)
      rows.push({
        label: t('confirmAction.amount'),
        value: formatCurrency(preview.amount, preview.currencyCode),
      });
    // Only surface the destination amount for a cross-currency transfer, where
    // it differs from the source amount/currency.
    if (
      preview.toAmount !== undefined &&
      preview.toAmount !== null &&
      (preview.toCurrencyCode !== preview.currencyCode ||
        preview.toAmount !== preview.amount)
    )
      rows.push({
        label: t('confirmAction.toAmount'),
        value: formatCurrency(
          preview.toAmount,
          preview.toCurrencyCode ?? undefined,
        ),
      });
    if (preview.transactionDate)
      rows.push({ label: t('confirmAction.date'), value: preview.transactionDate });
    if (preview.payeeName)
      rows.push({
        label: t('confirmAction.payee'),
        value: preview.payeeWillBeCreated
          ? `${preview.payeeName} ${t('confirmAction.newPayee')}`
          : preview.payeeName,
      });
    if (preview.categoryName)
      rows.push({
        label: t('confirmAction.category'),
        value: preview.categoryName,
      });
    if (preview.description)
      rows.push({
        label: t('confirmAction.description'),
        value: preview.description,
      });
    pushTagChange();
  } else if (type === 'delete_security') {
    if (preview.symbol)
      rows.push({ label: t('confirmAction.symbol'), value: preview.symbol });
    if (preview.securityName)
      rows.push({ label: t('confirmAction.name'), value: preview.securityName });
  } else if (type === 'create_security' || type === 'update_security') {
    if (preview.symbol)
      rows.push({ label: t('confirmAction.symbol'), value: preview.symbol });
    if (preview.securityName)
      rows.push({ label: t('confirmAction.name'), value: preview.securityName });
    rows.push({
      label: t('confirmAction.securityType'),
      value: preview.securityType || none,
    });
    rows.push({
      label: t('confirmAction.exchange'),
      value: preview.exchange || none,
    });
    if (preview.securityCurrency)
      rows.push({
        label: t('confirmAction.currency'),
        value: preview.securityCurrency,
      });
    if (preview.isFavourite)
      rows.push({
        label: t('confirmAction.favourite'),
        value: t('confirmAction.favouriteYes'),
      });
    // Only an edit that sets the active state names it.
    if (preview.isActive !== undefined)
      rows.push({
        label: t('confirmAction.activeState'),
        value: preview.isActive
          ? t('confirmAction.activeStateActive')
          : t('confirmAction.activeStateInactive'),
      });
  } else if (
    type === 'create_tag' ||
    type === 'update_tag' ||
    type === 'delete_tag'
  ) {
    rows.push(...tagCardRows(type, preview, t));
  } else if (refCard) {
    rows.push(...refCard.rows);
  } else if (type === 'delete_payee') {
    rows.push({
      label: t('confirmAction.name'),
      value: preview.name || none,
    });
  } else if (type === 'merge_payee') {
    // What the merge removes, what it keeps, and everything it moves: the
    // merged payee is deleted, so the card names each thing that changes hands.
    rows.push({ label: t('confirmAction.mergeSource'), value: preview.name || none });
    rows.push({
      label: t('confirmAction.mergeTarget'),
      value: preview.mergeTargetName || none,
    });
    rows.push({
      label: t('confirmAction.mergeMoves'),
      value: mergeMovesText(preview, t),
    });
    rows.push({
      label: t('confirmAction.mergeAlias'),
      value: preview.mergeAddsAlias
        ? t('confirmAction.mergeAliasAdded', { name: preview.name ?? '' })
        : t('confirmAction.mergeAliasNone'),
    });
  } else if (type === 'create_payee' || type === 'update_payee') {
    rows.push({
      label: t('confirmAction.name'),
      value: preview.name || none,
    });
    rows.push({
      label: t('confirmAction.category'),
      value: preview.categoryName || none,
    });
    // Only when the action says something about the address: a rename that
    // left it alone must not imply the website is being cleared.
    if (preview.website !== undefined) {
      rows.push({
        label: t('confirmAction.website'),
        value: preview.website || none,
      });
    }
    // Same rule for each contact field: shown only when the action sets it, so
    // a card never implies a change the commit is not making.
    if (preview.address !== undefined) {
      rows.push({
        label: t('confirmAction.address'),
        value: preview.address || none,
      });
    }
    if (preview.email !== undefined) {
      rows.push({
        label: t('confirmAction.email'),
        value: preview.email || none,
      });
    }
    if (preview.phone !== undefined) {
      rows.push({
        label: t('confirmAction.phone'),
        // Displayed, never the stored E.164: the person approving this card has
        // to recognise the number.
        value: formatPhoneForDisplay(preview.phone) || none,
      });
    }
    // The contact details above came from a lookup, not from the user: say so,
    // because approving stores them.
    if (preview.contactLookupSource) {
      rows.push({
        label: t('confirmAction.contactLookup'),
        value: t('confirmAction.contactLookupSuggested'),
      });
    }
    // An edit's alias changes and backfill, each only when the edit makes it.
    if (preview.addAliases && preview.addAliases.length > 0)
      rows.push({
        label: t('confirmAction.addAliases'),
        value: preview.addAliases.join(', '),
      });
    if (preview.removeAliases && preview.removeAliases.length > 0)
      rows.push({
        label: t('confirmAction.removeAliases'),
        value: preview.removeAliases.join(', '),
      });
    if (preview.transactionsToCategorize !== undefined)
      rows.push({
        label: t('confirmAction.uncategorizedTransactions'),
        value: t('confirmAction.transactionsToCategorize', {
          count: preview.transactionsToCategorize,
        }),
      });
  }

  const isSecurityResult =
    type === 'create_security' || type === 'update_security';
  // A merge's result id is the payee kept, so its link highlights that one.
  const isPayeeWriteType =
    type === 'create_payee' || type === 'update_payee' || type === 'merge_payee';
  const isTagWriteType = type === 'create_tag' || type === 'update_tag';
  // A deletion removes the record, so there is nothing to navigate to.
  const isDeletion =
    type === 'delete_transaction' ||
    type === 'delete_investment_transaction' ||
    type === 'delete_payee' ||
    type === 'delete_security' ||
    type === 'delete_tag';
  const viewLink = refCard
    ? refCard.viewLink
    : isDeletion
    ? null
    : isInvestmentTxType
      ? { href: '/investments', label: t('confirmAction.viewInvestments') }
      : isSecurityResult
        ? { href: highlightHref('/securities'), label: t('confirmAction.viewSecurities') }
        : isPayeeWriteType
          ? { href: highlightHref('/payees'), label: t('confirmAction.viewPayees') }
          : isTagWriteType
            ? { href: '/tags', label: t('confirmAction.viewTags') }
            : isCashTxType ||
                isTransferType ||
                type === 'categorize_transaction' ||
                type === 'delete_cash_leg_splits'
            ? {
                // Deep-link to the affected transaction so the list jumps to and
                // flashes that row; fall back to the unfiltered list if the id
                // is missing (e.g. an older pending action without a result).
                href: action.resultId
                  ? `/transactions?targetTransactionId=${action.resultId}`
                  : '/transactions',
                label: t('confirmAction.viewTransaction'),
              }
            : null;
  const successByType: Partial<Record<typeof type, string>> = {
    create_transaction: t('confirmAction.createdTransaction'),
    update_transaction: t('confirmAction.updatedTransaction'),
    delete_transaction: t('confirmAction.deletedTransaction'),
    delete_cash_leg_splits: t('confirmAction.unsplitCashLeg'),
    categorize_transaction: t('confirmAction.categorized'),
    create_investment_transaction: t(
      'confirmAction.createdInvestmentTransaction',
    ),
    update_investment_transaction: t(
      'confirmAction.updatedInvestmentTransaction',
    ),
    delete_investment_transaction: t(
      'confirmAction.deletedInvestmentTransaction',
    ),
    create_security: t('confirmAction.createdSecurity'),
    update_security: t('confirmAction.updatedSecurity'),
    delete_security: t('confirmAction.deletedSecurity'),
    create_payee: t('confirmAction.createdPayee'),
    update_payee: t('confirmAction.updatedPayee'),
    delete_payee: t('confirmAction.deletedPayee'),
    merge_payee: t('confirmAction.mergedPayee'),
    create_transfer: t('confirmAction.createdTransfer'),
    update_transfer: t('confirmAction.updatedTransfer'),
    create_tag: t('confirmAction.createdTag'),
    update_tag: t('confirmAction.updatedTag'),
    delete_tag: t('confirmAction.deletedTag'),
  };
  const successMessage = refCard?.done ?? successByType[type] ?? t('confirmAction.unknownDone');

  return (
    <div className="rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/60 dark:bg-blue-900/20 overflow-hidden">
      <div className="px-3 py-2 border-b border-blue-200 dark:border-blue-900/60">
        <span className="text-sm font-semibold text-blue-800 dark:text-blue-200">
          {title}
        </span>
      </div>
      <div className="px-3 py-2 space-y-1">
        {rows.map((row, i) => (
          <Row key={i} label={row.label} value={row.value} />
        ))}
        {type === 'delete_cash_leg_splits' &&
          removesTransferLegs(preview.cashLegSplitLines ?? []) && (
            <p className="text-xs text-amber-700 dark:text-amber-400 pt-1">
              {tTx('unsplitCashLeg.transferNote')}
            </p>
          )}
        {type === 'delete_cash_leg_splits' &&
          reconciledLegAccounts(preview.cashLegSplitLines ?? [], tTx).map((account) => (
            <p key={account} className="text-xs text-amber-700 dark:text-amber-400 pt-1">
              {tTx('unsplitCashLeg.reconciledLegNote', { account })}
            </p>
          ))}
        {preview.isReconciled &&
          (type === 'update_transaction' ||
            type === 'delete_transaction' ||
            type === 'delete_cash_leg_splits') && (
            <p className="text-xs text-amber-700 dark:text-amber-400 pt-1">
              {t('confirmAction.reconciledWarning')}
            </p>
          )}
        {preview.deletesTermDeposit && type === 'update_security' && (
          <p className="text-xs text-amber-700 dark:text-amber-400 pt-1">
            {t('confirmAction.deletesTermDeposit')}
          </p>
        )}
        {preview.splitLine && type === 'delete_transaction' && (
          <p className="text-xs text-amber-700 dark:text-amber-400 pt-1">
            {preview.splitLine.payeeName
              ? t('confirmAction.splitLineDeleteNote', {
                  payee: preview.splitLine.payeeName,
                  date: preview.splitLine.transactionDate,
                })
              : t('confirmAction.splitLineDeleteNoteNoPayee', {
                  date: preview.splitLine.transactionDate,
                })}
          </p>
        )}
        {redemptionSplit?.outcome === 'differs' && isInvestmentTxType && (
          <p className="text-xs text-amber-700 dark:text-amber-400 pt-1">
            {t('confirmAction.redemptionSplitDiffers')}
          </p>
        )}
        <RuleEffectsLines effects={preview.ruleEffects} currencyCode={preview.currencyCode} />
      </div>
      <div className="px-3 py-2 border-t border-blue-200 dark:border-blue-900/60">
        {status === 'pending' && (
          <div className="flex gap-2 justify-end">
            <Button variant="outline" size="sm" onClick={onCancel}>
              {cancelLabel ?? t('confirmAction.cancel')}
            </Button>
            <Button variant="primary" size="sm" onClick={onConfirm}>
              {t('confirmAction.approve')}
            </Button>
          </div>
        )}
        {status === 'confirming' && (
          <div className="flex justify-end">
            <Button variant="primary" size="sm" isLoading disabled>
              {t('confirmAction.submitting')}
            </Button>
          </div>
        )}
        {status === 'confirmed' && (
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="text-green-700 dark:text-green-400 font-medium">
              {successMessage}
            </span>
            {viewLink && (
              <Link
                href={viewLink.href}
                className="text-blue-600 dark:text-blue-400 hover:underline"
              >
                {viewLink.label}
              </Link>
            )}
          </div>
        )}
        {status === 'cancelled' && (
          <span className="text-sm text-gray-500 dark:text-gray-400">
            {t('confirmAction.cancelled')}
          </span>
        )}
        {status === 'expired' && (
          <span className="text-sm text-gray-500 dark:text-gray-400">
            {t('confirmAction.expired')}
          </span>
        )}
        {status === 'error' && (
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="text-red-600 dark:text-red-400">
              {action.errorMessage || t('confirmAction.error')}
            </span>
            <Button variant="outline" size="sm" onClick={onConfirm}>
              {t('confirmAction.retry')}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
