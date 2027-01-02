'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { splitTagChangeText } from '@/components/ai/split-tag-change-text';
import { foreignEntryText } from '@/components/ai/foreign-entry-text';
import { mergeMovesText, payeeAliasEditParts } from '@/components/ai/payee-edit-text';
import {
  isTaxFormActionType,
  taxFormBulkDone,
  taxFormBulkSecondary,
  taxFormBulkTitle,
} from '@/components/ai/tax-form-card-text';
import * as categoryCard from '@/components/ai/category-card-text';
import { tagRemovedFromText } from '@/components/ai/tag-card-text';
import { FX_RATE_DISPLAY_DECIMALS } from '@/lib/format';
import { Button } from '@/components/ui/Button';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { PendingAction, PendingActionPreviewRow } from '@/types/ai';
import { signedAmount } from '@/lib/basis-adjustment';
import { tradeQuantityText } from '@/lib/split-ratio';
import { formatPhoneForDisplay } from '@/lib/phone-number';
import { RuleEffectsLines } from '@/components/ai/RuleEffectsLines';

interface BulkConfirmationCardProps {
  action: PendingAction;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Confirmation card for the bulk "paste a table" actions
 * (`create_transactions`, `create_investment_transactions`). Renders one row
 * per parsed entry with a per-row badge for flagged rows that will be skipped,
 * and a single Approve all / Cancel control. The signed descriptor only carries
 * the valid rows; flagged rows are shown for transparency but never created.
 */
export function BulkConfirmationCard({
  action,
  onConfirm,
  onCancel,
}: BulkConfirmationCardProps) {
  const t = useTranslations('ai');
  const { formatCurrency, formatCurrencyPrecise, formatQuantity, formatNumber, formatPercentTrimmed } =
    useNumberFormat();
  const { preview, type, status } = action;
  // The generic batch envelope carries the operation on the (verbatim)
  // descriptor; standard create-bulk uses the dedicated create_transactions type.
  const batchOp =
    type === 'batch_actions'
      ? (action.descriptor as { operation?: string }).operation
      : undefined;
  // Investment rows: the dedicated bulk-create type, or a batch_actions envelope
  // carrying investment edits/deletions.
  const isInvestment =
    type === 'create_investment_transactions' ||
    batchOp === 'update_investment' ||
    batchOp === 'delete_investment';
  const isTransfer = batchOp === 'create_transfer';
  const isPayee =
    batchOp === 'create_payee' ||
    batchOp === 'update_payee' ||
    batchOp === 'delete_payee' ||
    batchOp === 'merge_payee';
  const isSecurity =
    batchOp === 'create_security' ||
    batchOp === 'update_security' ||
    batchOp === 'delete_security';
  const isTag =
    batchOp === 'create_tag' ||
    batchOp === 'update_tag' ||
    batchOp === 'delete_tag';
  const taxFormOp = isTaxFormActionType(batchOp) ? batchOp : null;
  const categoryOp = categoryCard.isCategoryActionType(batchOp) ? batchOp : null;

  const rows = preview.rows ?? [];
  const validCount = rows.filter((r) => r.status === 'ok').length;
  const flaggedCount = rows.length - validCount;

  const tagTitle =
    batchOp === 'create_tag'
      ? t('confirmAction.createTagsTitle')
      : batchOp === 'update_tag'
        ? t('confirmAction.updateTagsTitle')
        : t('confirmAction.deleteTagsTitle');
  const title = categoryOp
    ? categoryCard.categoryBulkTitle(categoryOp, t)
    : taxFormOp
    ? taxFormBulkTitle(taxFormOp, t)
    : isTag
    ? tagTitle
    : batchOp === 'update_investment'
      ? t('confirmAction.updateInvestmentTransactionsTitle')
      : batchOp === 'delete_investment'
        ? t('confirmAction.deleteInvestmentTransactionsTitle')
        : type === 'create_investment_transactions'
          ? t('confirmAction.createInvestmentTransactionsTitle')
          : batchOp === 'create_payee'
            ? t('confirmAction.createPayeesTitle')
            : batchOp === 'update_payee'
              ? t('confirmAction.updatePayeesTitle')
              : batchOp === 'delete_payee'
                ? t('confirmAction.deletePayeesTitle')
                : batchOp === 'merge_payee'
                  ? t('confirmAction.mergePayeesTitle')
                : batchOp === 'create_security'
                  ? t('confirmAction.createSecuritiesTitle')
                  : batchOp === 'update_security'
                    ? t('confirmAction.updateSecuritiesTitle')
                    : batchOp === 'delete_security'
                      ? t('confirmAction.deleteSecuritiesTitle')
                      : batchOp === 'update'
                  ? t('confirmAction.updateTransactionsTitle')
                  : batchOp === 'delete'
                    ? t('confirmAction.deleteTransactionsTitle')
                    : isTransfer
                      ? t('confirmAction.createTransfersTitle')
                      : t('confirmAction.createTransactionsTitle');

  const viewLink = isInvestment
    ? { href: '/investments', label: t('confirmAction.viewInvestments') }
    : isPayee
      ? { href: '/payees', label: t('confirmAction.viewPayees') }
      : isSecurity
        ? { href: '/securities', label: t('confirmAction.viewSecurities') }
        : isTag
          ? { href: '/tags', label: t('confirmAction.viewTags') }
        : taxFormOp
          ? { href: '/taxes/forms', label: t('confirmAction.viewTaxForms') }
        : categoryOp
          ? { href: '/categories', label: t('confirmAction.viewCategories') }
        : { href: '/transactions', label: t('confirmAction.viewTransaction') };

  // On success, prefer the server's actual affected count; fall back to the
  // number of valid rows the card displayed.
  const createdCount = action.resultCount ?? validCount;
  const tagSuccess =
    batchOp === 'create_tag'
      ? t('confirmAction.createdTags', { count: createdCount })
      : batchOp === 'update_tag'
        ? t('confirmAction.updatedTags', { count: createdCount })
        : t('confirmAction.deletedTags', { count: createdCount });
  const successMessage = categoryOp
    ? categoryCard.categoryBulkDone(categoryOp, createdCount, t)
    : taxFormOp
    ? taxFormBulkDone(taxFormOp, createdCount, t)
    : isTag
    ? tagSuccess
    : batchOp === 'update_investment'
      ? t('confirmAction.updatedInvestmentTransactions', { count: createdCount })
      : batchOp === 'delete_investment'
        ? t('confirmAction.deletedInvestmentTransactions', {
            count: createdCount,
          })
        : type === 'create_investment_transactions'
          ? t('confirmAction.createdInvestmentTransactions', {
              count: createdCount,
            })
          : batchOp === 'create_payee'
            ? t('confirmAction.createdPayees', { count: createdCount })
            : batchOp === 'update_payee'
              ? t('confirmAction.updatedPayees', { count: createdCount })
              : batchOp === 'delete_payee'
                ? t('confirmAction.deletedPayees', { count: createdCount })
                : batchOp === 'merge_payee'
                  ? t('confirmAction.mergedPayees', { count: createdCount })
                : batchOp === 'create_security'
                  ? t('confirmAction.createdSecurities', { count: createdCount })
                  : batchOp === 'update_security'
                    ? t('confirmAction.updatedSecurities', {
                        count: createdCount,
                      })
                    : batchOp === 'delete_security'
                      ? t('confirmAction.deletedSecurities', {
                          count: createdCount,
                        })
                      : batchOp === 'update'
                  ? t('confirmAction.updatedTransactions', { count: createdCount })
                  : batchOp === 'delete'
                    ? t('confirmAction.deletedTransactions', {
                        count: createdCount,
                      })
                    : isTransfer
                      ? t('confirmAction.createdTransfers', { count: createdCount })
                      : t('confirmAction.createdTransactions', {
                          count: createdCount,
                        });
  const skippedAtConfirm = action.resultSkipped?.length ?? 0;

  function describeRow(row: PendingActionPreviewRow): {
    primary: string;
    secondary: string;
  } {
    const date = row.transactionDate ?? '';
    if (isInvestment) {
      const actionLabel = row.investmentAction
        ? t(
            `confirmAction.investmentActions.${row.investmentAction}` as Parameters<
              typeof t
            >[0],
          )
        : '';
      const symbol = row.symbol ?? '';
      const series = row.bondSeriesCode
        ? `${t('confirmAction.bondSeries')} ${row.bondSeriesCode}`
        : '';
      const primary = [
        date,
        [actionLabel, symbol, series].filter(Boolean).join(' '),
      ]
        .filter(Boolean)
        .join(' · ');
      const parts: string[] = [];
      if (row.quantity !== undefined && row.quantity !== null) {
        const priceText =
          row.price !== undefined && row.price !== null
            ? ` @ ${formatCurrencyPrecise(row.price, row.securityCurrency ?? undefined)}`
            : '';
        const quantityText = tradeQuantityText(row.investmentAction, row.quantity, formatQuantity);
        parts.push(`${quantityText}${priceText}`);
      }
      // A distribution's gross, each fee and tax with its category, the net,
      // and the income category: what each signed row writes
      // (docs/specs/investment-charges.md section 13).
      const currency = row.securityCurrency ?? undefined;
      const isDistribution = row.grossAmount !== undefined && row.grossAmount !== null;
      if (isDistribution) {
        parts.push(
          `${t('confirmAction.grossAmount')} ${formatCurrency(row.grossAmount as number, currency)}`,
        );
      }
      for (const line of row.chargeLines ?? []) {
        const amount = formatCurrency(line.amount, currency);
        const detail = [line.categoryName, line.memo].filter(Boolean).join(', ');
        parts.push(
          `${t(line.kind === 'TAX' ? 'confirmAction.chargeTax' : 'confirmAction.chargeFee')} ${
            detail ? t('confirmAction.chargeLineDetail', { amount, detail }) : amount
          }`,
        );
      }
      if (row.totalAmount !== undefined && (row.totalAmount !== 0 || isDistribution)) {
        parts.push(
          isDistribution
            ? `${t('confirmAction.netAmount')} ${formatCurrency(row.totalAmount, currency)}`
            : formatCurrency(row.totalAmount, currency),
        );
      }
      if (row.basisAdjustment !== undefined) {
        const change = signedAmount(row.basisAdjustment, (amount) => formatCurrency(amount, currency));
        parts.push(`${t('confirmAction.costBasisChange')} ${change}`);
        if (row.costBasisAfter != null) {
          parts.push(`${t('confirmAction.costBasisAfter')} ${formatCurrency(row.costBasisAfter, currency)}`);
        }
      }
      if (row.incomeCategoryName) {
        parts.push(`${t('confirmAction.incomeCategory')} ${row.incomeCategoryName}`);
      }
      if (row.accruedInterest) {
        parts.push(
          `${t('confirmAction.accruedInterest')} ${formatCurrency(
            row.accruedInterest,
            row.securityCurrency ?? undefined,
          )}`,
        );
      }
      if (row.bondRedemptionSplit?.outcome === 'differs') {
        parts.push(t('confirmAction.redemptionSplitDiffers'));
      }
      return { primary, secondary: parts.join(' · ') };
    }
    if (isTransfer) {
      const route = [row.fromAccountName, row.toAccountName]
        .filter(Boolean)
        .join(' → ');
      const primary = [date, route].filter(Boolean).join(' · ');
      const parts: string[] = [];
      if (row.amount !== undefined) {
        parts.push(formatCurrency(row.amount, row.currencyCode));
      }
      if (
        row.toAmount !== undefined &&
        row.toAmount !== null &&
        (row.toCurrencyCode !== row.currencyCode || row.toAmount !== row.amount)
      ) {
        parts.push(
          `→ ${formatCurrency(row.toAmount, row.toCurrencyCode ?? undefined)}`,
        );
      }
      if (row.payeeName)
        parts.push(
          row.payeeWillBeCreated
            ? `${row.payeeName} ${t('confirmAction.newPayee')}`
            : row.payeeName,
        );
      return { primary, secondary: parts.join(' · ') };
    }
    if (batchOp === 'merge_payee') {
      // The payee merged away (deleted) into the one kept, then what moves and
      // whether the merged name stays as an alias. A flagged row has only its
      // name and its reason.
      if (row.status !== 'ok') return { primary: row.name || '', secondary: '' };
      return {
        primary: t('confirmAction.mergeRow', {
          source: row.name ?? '',
          target: row.mergeTargetName ?? '',
        }),
        secondary: [
          mergeMovesText(row, t).split('\n').join(' · '),
          row.mergeAddsAlias ? t('confirmAction.mergeRowAlias') : '',
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }
    if (isPayee) {
      // The row has two slots, so the category and every optional field share
      // the second one. The address is included and goes last, so the one value
      // long enough to wrap does it at the end rather than in the middle.
      //
      // The two groups have different contracts and cannot be formatted the
      // same way. `categoryName` is always resolved, so its null means "this
      // payee has no default category" and is simply left out. The optional
      // fields distinguish undefined (the edit does not touch this field) from
      // null (the edit clears it), and a cleared field has to say so: dropping
      // it on truthiness renders a deletion as blank space, so the user
      // approves a change the card never showed them. The individual card draws
      // the same distinction -- and in bulk mode this row is the only card
      // there is.
      const optional = [
        row.website,
        row.email,
        // Displayed, never the stored E.164. `undefined` still means "this edit
        // does not touch the field" and `null` still means "cleared", so the
        // formatter is applied only to a value that is actually there.
        row.phone == null ? row.phone : formatPhoneForDisplay(row.phone),
        row.address,
      ]
        .filter((value) => value !== undefined)
        .map((value) => value || t('confirmAction.none'));
      return {
        primary: row.name || '',
        secondary: [row.categoryName, ...optional, ...payeeAliasEditParts(row, t)]
          .filter(Boolean)
          .join(' · '),
      };
    }
    if (isTag) {
      // The tag after the action, and what the action does to it: a rename
      // names the tag it renames, a colour or icon shows only when set, and a
      // deletion says how many rows lose the tag.
      const parts: string[] = [];
      if (row.previousName)
        parts.push(t('confirmAction.tagRenamedFrom', { name: row.previousName }));
      if (row.tagColor !== undefined)
        parts.push(`${t('confirmAction.tagColor')}: ${row.tagColor || t('confirmAction.none')}`);
      if (row.tagIcon !== undefined)
        parts.push(`${t('confirmAction.tagIcon')}: ${row.tagIcon || t('confirmAction.none')}`);
      if (row.tagCarriedCount !== undefined) parts.push(tagRemovedFromText(row, t));
      return { primary: row.name || '', secondary: parts.join(' · ') };
    }
    if (taxFormOp) {
      return {
        primary: row.name || '',
        secondary: taxFormBulkSecondary(taxFormOp, row, t),
      };
    }
    if (categoryOp) {
      const text = { t, formatPercent: formatPercentTrimmed };
      return {
        primary: row.name || '',
        secondary: categoryCard.categoryBulkSecondary(categoryOp, row, text),
      };
    }
    if (isSecurity) {
      const parts = [row.securityName || ''];
      if (row.isActive !== undefined)
        parts.push(
          `${t('confirmAction.activeState')}: ${
            row.isActive
              ? t('confirmAction.activeStateActive')
              : t('confirmAction.activeStateInactive')
          }`,
        );
      if (row.deletesTermDeposit) parts.push(t('confirmAction.deletesTermDeposit'));
      return {
        primary: row.symbol || '',
        secondary: parts.filter(Boolean).join(' · '),
      };
    }
    const payee = row.payeeName || row.accountName || '';
    const primary = [date, payee].filter(Boolean).join(' · ');
    const parts: string[] = [];
    if (row.amount !== undefined) {
      parts.push(formatCurrency(row.amount, row.currencyCode));
    }
    if (row.categoryName) parts.push(row.categoryName);
    // A row that replaces a split set has no single category: show the lines,
    // because those are what approving the card writes.
    if (row.splits && row.splits.length > 0) {
      parts.push(
        row.splits
          .map(
            (split) =>
              `${split.categoryName ?? t('confirmAction.uncategorized')} ${formatCurrency(
                split.amount,
                row.currencyCode,
              )}${
                split.tagNames && split.tagNames.length > 0
                  ? ` (${t('confirmAction.splitLineTags', { tags: split.tagNames.join(', ') })})`
                  : ''
              }`,
          )
          .join(' + '),
      );
    }
    // Entered in another currency: what was paid and at which rate.
    const foreignEntry = foreignEntryText(row, row.currencyCode, t, {
      currency: formatCurrency,
      rate: (rate) => formatNumber(rate, FX_RATE_DISPLAY_DECIMALS),
    });
    if (foreignEntry && 'cleared' in foreignEntry) {
      parts.push(t('confirmAction.fxClearedBulk'));
    } else if (foreignEntry) {
      parts.push(
        foreignEntry.rate
          ? t('confirmAction.fxPaidAtBulk', { paid: foreignEntry.paid, rate: foreignEntry.rate })
          : t('confirmAction.fxPaidBulk', { paid: foreignEntry.paid }),
      );
    }
    // The tags the row adds and removes; its other tags stay.
    if (row.tagNames && row.tagNames.length > 0) {
      parts.push(
        t('confirmAction.bulkTagsAdded', {
          tags: row.tagNames
            .map((name) =>
              row.newTagNames?.includes(name) ? `${name} ${t('confirmAction.newTag')}` : name,
            )
            .join(', '),
        }),
      );
    }
    if (row.removeTagNames && row.removeTagNames.length > 0) {
      parts.push(
        t('confirmAction.bulkTagsRemoved', {
          tags: row.removeTagNames.join(', '),
        }),
      );
    }
    // The tags the row changes on existing split lines, line by line.
    row.splitTagChanges?.forEach((line) => {
      parts.push(
        splitTagChangeText(line, t, (amount) => formatCurrency(amount, row.currencyCode)),
      );
    });
    return { primary, secondary: parts.join(' · ') };
  }

  return (
    <div className="rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/60 dark:bg-blue-900/20 overflow-hidden">
      <div className="px-3 py-2 border-b border-blue-200 dark:border-blue-900/60 flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-blue-800 dark:text-blue-200">
          {title}
        </span>
        <span className="text-xs text-blue-700/80 dark:text-blue-300/80">
          {t('confirmAction.bulkRowSummary', {
            valid: validCount,
            skipped: flaggedCount,
          })}
        </span>
      </div>
      <div className="max-h-64 overflow-y-auto divide-y divide-blue-100 dark:divide-blue-900/40">
        {rows.map((row, i) => {
          const { primary, secondary } = describeRow(row);
          const isError = row.status === 'error';
          return (
            <div
              key={i}
              className={`px-3 py-1.5 text-sm ${isError ? 'opacity-70' : ''}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-900 dark:text-gray-100 break-words">
                  {primary || `#${i + 1}`}
                </span>
                {isError ? (
                  <span className="flex-shrink-0 text-[10px] uppercase tracking-wide rounded px-1.5 py-0.5 bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300">
                    {t('confirmAction.rowSkippedBadge')}
                  </span>
                ) : (
                  row.isReconciled && (
                    <span className="flex-shrink-0 text-[10px] uppercase tracking-wide rounded px-1.5 py-0.5 bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300">
                      {t('confirmAction.reconciledBadge')}
                    </span>
                  )
                )}
              </div>
              {!isError && secondary && (
                <div className="text-xs text-gray-500 dark:text-gray-400">
                  {secondary}
                </div>
              )}
              {!isError && row.splitLine && (
                <div className="text-xs text-amber-700 dark:text-amber-400">
                  {row.splitLine.payeeName
                    ? t('confirmAction.splitLineDeleteNote', {
                        payee: row.splitLine.payeeName,
                        date: row.splitLine.transactionDate,
                      })
                    : t('confirmAction.splitLineDeleteNoteNoPayee', {
                        date: row.splitLine.transactionDate,
                      })}
                </div>
              )}
              {!isError && (
                // A transfer or split the rules add moves another account's balance: never hidden.
                <RuleEffectsLines effects={row.ruleEffects} currencyCode={row.currencyCode} />
              )}
              {isError && row.error && (
                <div className="text-xs text-amber-700 dark:text-amber-400">
                  {row.error}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="px-3 py-2 border-t border-blue-200 dark:border-blue-900/60">
        {status === 'pending' && (
          <div className="flex gap-2 justify-end">
            <Button variant="outline" size="sm" onClick={onCancel}>
              {t('confirmAction.cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={onConfirm}
              disabled={validCount === 0}
            >
              {t('confirmAction.approveAll')}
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
              {skippedAtConfirm > 0 &&
                ` · ${t('confirmAction.rowsSkipped', { count: skippedAtConfirm })}`}
            </span>
            <Link
              href={viewLink.href}
              className="text-blue-600 dark:text-blue-400 hover:underline"
            >
              {viewLink.label}
            </Link>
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
