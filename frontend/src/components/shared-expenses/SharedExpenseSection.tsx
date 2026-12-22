"use client";

import { useCallback, useState, type KeyboardEvent } from "react";
import toast from "react-hot-toast";
import { useTranslations } from "next-intl";
import { Button, ButtonLink } from "@/components/ui/Button";
import { InfoTooltip } from "@/components/ui/InfoTooltip";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { useReportData } from "@/hooks/useReportData";
import {
  canLinkSharedExpense,
  isOwnTransaction,
  shareTransactionHref,
} from "@/lib/shared-link";
import { sharedExpensesApi } from "@/lib/shared-expenses";
import { useAuthStore } from "@/store/authStore";
import type { Transaction } from "@/types/transaction";
import {
  followThrough,
  SharedLinkedEntrySummary,
} from "./SharedLinkedEntrySummary";
import { SharedLinkEntryDialog } from "./SharedLinkEntryDialog";
import { SharedError } from "./SharedPrimitives";

/**
 * The saved transaction's Shared expense section, in every form style: what it
 * is linked to, or the two ways to link it. A link is private to the reader, so
 * a delegate and another owner's row draw nothing (SE-015). A row no link can
 * be made for draws nothing until it has one.
 */
export function SharedExpenseSection({
  transaction,
  onChanged,
  onNavigate,
}: {
  transaction: Transaction;
  /** The link changed: the host refreshes what shows the row's badge. */
  onChanged?: () => void;
  onNavigate?: (href: string) => void;
}) {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const actingAsUserId = useAuthStore((s) => s.actingAsUserId);
  if (!isOwnTransaction(transaction, userId, actingAsUserId)) return null;
  return (
    <OwnSharedExpense
      transaction={transaction}
      // Only a fresh answer says whether the row is linked now.
      linkable={canLinkSharedExpense(
        { ...transaction, sharedLink: undefined },
        userId,
        actingAsUserId,
      )}
      onChanged={onChanged}
      onNavigate={onNavigate}
    />
  );
}

function OwnSharedExpense({
  transaction,
  linkable,
  onChanged,
  onNavigate,
}: {
  transaction: Transaction;
  linkable: boolean;
  onChanged?: () => void;
  onNavigate?: (href: string) => void;
}) {
  const t = useTranslations("sharedExpenses");
  const data = useReportData(
    () => sharedExpensesApi.transactionLink(transaction.id),
    [transaction.id],
    { requestKey: transaction.id },
  );
  const [picking, setPicking] = useState(false);
  const closePicker = useCallback(() => setPicking(false), []);
  const current = data.dataKey === transaction.id ? data.data : null;
  const changed = () => {
    data.reload();
    onChanged?.();
  };
  const createHref = shareTransactionHref(transaction.id);

  let body;
  if (data.error) {
    body = (
      <SharedError
        error={data.error}
        title={t("linkLoadFailed")}
        retry={data.reload}
      />
    );
  } else if (!current) {
    if (!linkable && !transaction.sharedLink) return null;
    body = <LoadingSpinner />;
  } else if (current.link) {
    body = (
      <SharedLinkedEntrySummary
        link={current.link}
        onUnlinked={changed}
        onNavigate={onNavigate}
      />
    );
  } else {
    if (!linkable) return null;
    body = (
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setPicking(true)}
        >
          {t("linkToExpense")}
        </Button>
        <ButtonLink
          href={createHref}
          size="sm"
          variant="outline"
          onClick={followThrough(createHref, onNavigate)}
        >
          {t("createSharedExpense")}
        </ButtonLink>
      </div>
    );
  }

  // This sits inside the transaction's `<form>`: Enter in one of the picker's
  // inputs must not save the transaction.
  const swallowEnter = (event: KeyboardEvent<HTMLElement>) => {
    if (
      event.key === "Enter" &&
      (event.target as HTMLElement).tagName === "INPUT"
    )
      event.preventDefault();
  };

  return (
    <section
      aria-label={t("linkSection")}
      className="space-y-3 rounded-lg border border-gray-200 p-4 dark:border-gray-700"
      data-testid="shared-expense-section"
      onKeyDown={swallowEnter}
    >
      <div className="flex items-center gap-2">
        <h3 className="font-semibold">{t("linkSection")}</h3>
        <InfoTooltip
          text={t("linkSectionHelp")}
          learnMore="sharedExpenseLinks"
          usePortal
        />
      </div>
      {body}
      {picking && (
        <SharedLinkEntryDialog
          transactionId={transaction.id}
          onClose={closePicker}
          onLinked={() => {
            setPicking(false);
            toast.success(t("linkAdded"));
            changed();
          }}
        />
      )}
    </section>
  );
}
