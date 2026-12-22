"use client";

import { useTranslations } from "next-intl";
import { useDateFormat } from "@/hooks/useDateFormat";
import { useReportData } from "@/hooks/useReportData";
import { accountsApi } from "@/lib/accounts";
import { sharedExpensesApi } from "@/lib/shared-expenses";
import type { SharedEntry } from "@/types/shared-expense";
import { SharedLinkPickerDialog } from "./SharedLinkPickerDialog";
import {
  SharedLinkTransactionFacts,
  useLinkAmountText,
  useLinkTransactionName,
} from "./SharedLinkTransactionFacts";

/** The reader's own transactions that could be linked to an entry. */
export function SharedLinkTransactionDialog({
  groupId,
  entry,
  onClose,
  onLinked,
}: {
  groupId: string;
  entry: Pick<SharedEntry, "id">;
  onClose: () => void;
  onLinked: () => void;
}) {
  const t = useTranslations("sharedExpenses");
  const { formatDate } = useDateFormat();
  const amountText = useLinkAmountText();
  const nameOf = useLinkTransactionName();
  const accounts = useReportData(() => accountsApi.getAll(true), []);

  return (
    <SharedLinkPickerDialog
      requestId={entry.id}
      title={t("linkTransaction")}
      description={t("linkPickerHelp")}
      searchLabel={t("linkSearch")}
      filter={{
        label: t("linkAccount"),
        options: (accounts.data ?? [])
          .filter((account) => !account.isJoint && !account.managedPurpose)
          .map((account) => ({ value: account.id, label: account.name })),
        error: accounts.error,
        errorTitle: t("linkAccountsFailed"),
        retry: accounts.reload,
      }}
      load={({ filterId, ...query }) =>
        sharedExpensesApi.transactionCandidates(groupId, entry.id, {
          ...query,
          accountId: filterId,
        })
      }
      rowKey={(row) => row.transactionId}
      renderRow={(row) => <SharedLinkTransactionFacts row={row} />}
      rowLabel={(row) =>
        t("linkThis", {
          name: nameOf(row),
          date: formatDate(row.date),
          amount: amountText(row.amount, row.currencyCode),
        })
      }
      link={(row) =>
        sharedExpensesApi.linkTransaction(groupId, entry.id, row.transactionId)
      }
      emptyTitle={(from, to) => t("linkNoCandidates", { from, to })}
      emptyHelp={t("linkNoCandidatesHelp")}
      onClose={onClose}
      onLinked={onLinked}
    />
  );
}
