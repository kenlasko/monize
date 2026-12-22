"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/Badge";
import { useDateFormat } from "@/hooks/useDateFormat";
import { useReportData } from "@/hooks/useReportData";
import { sharedExpensesApi } from "@/lib/shared-expenses";
import type { SharedEntryCandidate } from "@/types/shared-expense";
import { SharedLinkPickerDialog } from "./SharedLinkPickerDialog";
import { useLinkAmountText } from "./SharedLinkTransactionFacts";

/** The entries, across the reader's groups, a transaction could be linked to. */
export function SharedLinkEntryDialog({
  transactionId,
  onClose,
  onLinked,
}: {
  transactionId: string;
  onClose: () => void;
  onLinked: () => void;
}) {
  const t = useTranslations("sharedExpenses");
  const { formatDate } = useDateFormat();
  const amountText = useLinkAmountText();
  const groups = useReportData(sharedExpensesApi.groups, []);
  const ownText = (row: SharedEntryCandidate) =>
    amountText(Number(row.ownAmount), row.currencyCode);

  return (
    <SharedLinkPickerDialog
      requestId={transactionId}
      title={t("linkToExpense")}
      description={t("linkEntryPickerHelp")}
      searchLabel={t("linkEntrySearch")}
      filter={{
        label: t("group"),
        options: (groups.data ?? []).map((group) => ({
          value: group.id,
          label: group.name,
        })),
        error: groups.error,
        errorTitle: t("linkGroupsFailed"),
        retry: groups.reload,
      }}
      load={({ filterId, ...query }) =>
        sharedExpensesApi.entryCandidates(transactionId, {
          ...query,
          groupId: filterId,
        })
      }
      rowKey={(row) => row.entryId}
      renderRow={(row) => (
        <div className="min-w-0 flex-1 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="min-w-0 break-words font-medium text-gray-900 dark:text-gray-100">
              {row.title}
            </span>
            <span className="ml-auto tabular-nums whitespace-nowrap font-semibold">
              {ownText(row)}
            </span>
          </div>
          <p className="break-words text-gray-500 dark:text-gray-400">
            {t("linkEntryMeta", {
              group: row.groupName,
              date: formatDate(row.date),
              type: t(row.type),
            })}
          </p>
          {row.state !== "POSTED" && (
            <Badge variant="amber">{t(row.state)}</Badge>
          )}
        </div>
      )}
      rowLabel={(row) =>
        t("linkThis", {
          name: row.title,
          date: formatDate(row.date),
          amount: ownText(row),
        })
      }
      link={(row) =>
        sharedExpensesApi.linkTransaction(
          row.groupId,
          row.entryId,
          transactionId,
        )
      }
      emptyTitle={(from, to) => t("linkEntryNoCandidates", { from, to })}
      emptyHelp={t("linkEntryNoCandidatesHelp")}
      onClose={onClose}
      onLinked={onLinked}
    />
  );
}
