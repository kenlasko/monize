"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/Badge";
import { LinkifiedText } from "@/components/ui/LinkifiedText";
import { useDateFormat } from "@/hooks/useDateFormat";
import { useNumberFormat } from "@/hooks/useNumberFormat";
import { withCurrencyCode } from "@/lib/format";
import type { SharedLinkTransaction } from "@/types/shared-expense";
import { TransactionStatus } from "@/types/transaction";

/** An amount as text for a sentence or a label, naming a currency that is not the reader's. */
export function useLinkAmountText() {
  const { formatCurrency, defaultCurrency } = useNumberFormat();
  return useCallback(
    (amount: number, currency: string) =>
      withCurrencyCode(
        formatCurrency(amount, currency),
        currency,
        defaultCurrency,
      ),
    [formatCurrency, defaultCurrency],
  );
}

/** What a transaction is called here: its payee, else its description. */
export function useLinkTransactionName() {
  const t = useTranslations("sharedExpenses");
  return (row: SharedLinkTransaction) =>
    row.payeeName || row.description || t("bankTransaction");
}

/**
 * One of the reader's transactions as the linked list and the picker both show
 * it: payee, date and account, and what the account moved by, with the figure
 * entered in another currency beside it. Neither amount is compared with the
 * entry's: a tip or a bank fee makes them differ for good reasons.
 */
export function SharedLinkTransactionFacts({
  row,
}: {
  row: SharedLinkTransaction;
}) {
  const t = useTranslations("sharedExpenses");
  const tt = useTranslations("transactions");
  const { formatDate } = useDateFormat();
  const amountText = useLinkAmountText();
  const name = useLinkTransactionName()(row);
  return (
    <div className="min-w-0 flex-1 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="min-w-0 break-words font-medium text-gray-900 dark:text-gray-100">
          {!row.payeeName && row.description ? (
            <LinkifiedText text={row.description} />
          ) : (
            name
          )}
        </span>
        <span className="ml-auto tabular-nums whitespace-nowrap font-semibold">
          {amountText(row.amount, row.currencyCode)}
        </span>
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-gray-500 dark:text-gray-400">
        <span className="min-w-0 break-words">
          {t("linkDateAccount", {
            date: formatDate(row.date),
            account: row.accountName,
          })}
        </span>
        {row.originalAmount !== null && row.originalCurrencyCode !== null && (
          <span className="ml-auto tabular-nums whitespace-nowrap">
            {amountText(row.originalAmount, row.originalCurrencyCode)}
          </span>
        )}
      </div>
      {row.payeeName && row.description && (
        <p className="break-words text-gray-500 dark:text-gray-400">
          <LinkifiedText text={row.description} />
        </p>
      )}
      {row.status === TransactionStatus.VOID && (
        <Badge>{tt("form.statusOptions.void")}</Badge>
      )}
    </div>
  );
}
