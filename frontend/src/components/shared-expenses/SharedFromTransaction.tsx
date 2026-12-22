"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { useTranslations } from "next-intl";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { useDateFormat } from "@/hooks/useDateFormat";
import { useReportData } from "@/hooks/useReportData";
import { canLinkSharedExpense, isOwnTransaction } from "@/lib/shared-link";
import { sharedExpensesApi } from "@/lib/shared-expenses";
import { transactionsApi } from "@/lib/transactions";
import { buildTransactionsHref } from "@/lib/transactions-href";
import { useAuthStore } from "@/store/authStore";
import type { Transaction } from "@/types/transaction";
import { SharedCreateFromTransaction } from "./SharedCreateFromTransaction";
import {
  followThrough,
  SharedLinkedEntrySummary,
} from "./SharedLinkedEntrySummary";
import { SharedLinkEntryDialog } from "./SharedLinkEntryDialog";
import { useLinkAmountText } from "./SharedLinkTransactionFacts";
import { SharedError, SharedNotice } from "./SharedPrimitives";

/**
 * What "Split With People" opens: the transaction, and either what it is linked
 * to or the two ways to link it, by creating an entry in a group or choosing
 * one already recorded. A delegate is asked for nothing: a link is private to
 * the person (SE-015).
 */
export function SharedFromTransaction({
  transactionId,
}: {
  transactionId: string;
}) {
  const t = useTranslations("sharedExpenses");
  const actingAsUserId = useAuthStore((s) => s.actingAsUserId);
  if (actingAsUserId !== null)
    return <SharedNotice>{t("ownContextOnly")}</SharedNotice>;
  return (
    <OwnTransaction key={transactionId} transactionId={transactionId} />
  );
}

function OwnTransaction({ transactionId }: { transactionId: string }) {
  const t = useTranslations("sharedExpenses");
  const router = useRouter();
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const transaction = useReportData(
    () => transactionsApi.getById(transactionId),
    [transactionId],
  );
  const link = useReportData(
    () => sharedExpensesApi.transactionLink(transactionId),
    [transactionId],
  );

  if (transaction.error)
    return (
      <SharedError
        error={transaction.error}
        title={t("linkTransactionFailed")}
        retry={transaction.reload}
      />
    );
  if (!transaction.data) return <LoadingSpinner />;
  const row = transaction.data;
  if (!isOwnTransaction(row, userId, null))
    return <SharedNotice>{t("linkNotYours")}</SharedNotice>;

  const back = buildTransactionsHref({
    targetTransactionId: transactionId,
    accountStatus: "all",
  });
  let body;
  if (link.error) {
    body = (
      <SharedError
        error={link.error}
        title={t("linkLoadFailed")}
        retry={link.reload}
      />
    );
  } else if (!link.data) {
    body = <LoadingSpinner />;
  } else if (link.data.link) {
    body = (
      <Card padding="md">
        <SharedLinkedEntrySummary
          link={link.data.link}
          onUnlinked={link.reload}
          onNavigate={(href) => router.push(href)}
        />
      </Card>
    );
  } else if (
    // The row was read before an unlink made here: the link just answered is
    // the one that says whether it is linked now.
    !canLinkSharedExpense({ ...row, sharedLink: undefined }, userId, null)
  ) {
    body = <SharedNotice>{t("linkIneligible")}</SharedNotice>;
  } else {
    body = <LinkChoices transaction={row} onLinked={link.reload} />;
  }

  return (
    <div className="space-y-5">
      <TransactionSummary transaction={row} />
      <SharedNotice>{t("bankPrivacyHelp")}</SharedNotice>
      {body}
      <ButtonLink
        href={back}
        variant="outline"
        onClick={followThrough(back, (href) => router.push(href))}
      >
        {t("linkViewTransaction")}
      </ButtonLink>
    </div>
  );
}

function TransactionSummary({ transaction }: { transaction: Transaction }) {
  const t = useTranslations("sharedExpenses");
  const { formatDate } = useDateFormat();
  const amountText = useLinkAmountText();
  const name =
    transaction.payee?.name ||
    transaction.payeeName ||
    transaction.description ||
    t("bankTransaction");
  return (
    <Card padding="md" className="text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="min-w-0 break-words font-medium">{name}</span>
        <span className="ml-auto tabular-nums whitespace-nowrap font-semibold">
          {amountText(Number(transaction.amount), transaction.currencyCode)}
        </span>
      </div>
      <p className="text-gray-500 dark:text-gray-400">
        {t("linkDateAccount", {
          date: formatDate(transaction.transactionDate),
          account: transaction.account?.name ?? "",
        })}
      </p>
    </Card>
  );
}

function LinkChoices({
  transaction,
  onLinked,
}: {
  transaction: Transaction;
  onLinked: () => void;
}) {
  const t = useTranslations("sharedExpenses");
  const [picking, setPicking] = useState(false);
  const closePicker = useCallback(() => setPicking(false), []);
  return (
    <div className="grid gap-5 lg:grid-cols-2 lg:items-start">
      <SharedCreateFromTransaction
        transaction={transaction}
        onLinked={onLinked}
      />
      <Card padding="md" className="space-y-3">
        <h2 className="font-semibold">{t("matchExistingExpense")}</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          {t("linkExistingHelp")}
        </p>
        <Button type="button" variant="outline" onClick={() => setPicking(true)}>
          {t("linkToExpense")}
        </Button>
      </Card>
      {picking && (
        <SharedLinkEntryDialog
          transactionId={transaction.id}
          onClose={closePicker}
          onLinked={() => {
            setPicking(false);
            toast.success(t("linkAdded"));
            onLinked();
          }}
        />
      )}
    </div>
  );
}
