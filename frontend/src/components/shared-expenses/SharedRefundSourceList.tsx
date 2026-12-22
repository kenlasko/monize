"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { useDateFormat } from "@/hooks/useDateFormat";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useReportData } from "@/hooks/useReportData";
import { sharedExpensesApi } from "@/lib/shared-expenses";
import type { SharedEntry } from "@/types/shared-expense";
import { useLinkAmountText } from "./SharedLinkTransactionFacts";
import { SharedError } from "./SharedPrimitives";

/**
 * The group's expenses a refund can be recorded against, paged by the server.
 * One that cannot be refunded yet (a draft, a cancelled one) is listed and not
 * choosable, so no page comes back short.
 */
export function SharedRefundSourceList({
  groupId,
  onChoose,
}: {
  groupId: string;
  onChoose: (entry: SharedEntry) => void;
}) {
  const t = useTranslations("sharedExpenses");
  const { formatDate } = useDateFormat();
  const amountText = useLinkAmountText();
  const [draft, setDraft] = useState("");
  const search = useDebouncedValue(draft.trim(), 300);
  // The pages walked so far, the last one shown.
  const [offsets, setOffsets] = useState([0]);
  const offset = offsets[offsets.length - 1];
  const key = JSON.stringify({ groupId, search, offset });
  const data = useReportData(
    () =>
      sharedExpensesApi.group(groupId, offset, {
        type: "EXPENSE",
        search: search || undefined,
      }),
    [key],
    { requestKey: key },
  );
  const current =
    data.dataKey === key && !data.isLoading && !data.error ? data.data : null;

  let list;
  if (data.error) {
    list = <SharedError error={data.error} retry={data.reload} />;
  } else if (!current) {
    list = <LoadingSpinner />;
  } else if (current.entries.length === 0) {
    list = <p className="text-sm">{t("noMatchingEntries")}</p>;
  } else {
    list = (
      <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
        {current.entries.map((entry) => {
          const amount = amountText(
            Number(entry.originalAmount),
            entry.currencyCode,
          );
          return (
            <li
              key={entry.id}
              className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:gap-4"
            >
              <div className="min-w-0 flex-1 text-sm">
                <p className="break-words font-medium">{entry.title}</p>
                <p className="text-gray-500 dark:text-gray-400">
                  {`${formatDate(entry.date)} · ${amount}`}
                </p>
                {entry.state !== "POSTED" && (
                  <Badge variant="amber">{t(entry.state)}</Badge>
                )}
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="w-full sm:w-auto"
                disabled={entry.state !== "POSTED"}
                aria-label={t("linkRefundChoose", {
                  title: entry.title,
                  date: formatDate(entry.date),
                })}
                onClick={() => onChoose(entry)}
              >
                {t("choose")}
              </Button>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">{t("linkRefundPick")}</legend>
      <Input
        type="search"
        aria-label={t("linkEntrySearch")}
        placeholder={t("linkEntrySearch")}
        value={draft}
        maxLength={200}
        autoComplete="off"
        onChange={(event) => {
          setDraft(event.target.value);
          setOffsets([0]);
        }}
      />
      {list}
      {current && (offset > 0 || current.nextOffset !== null) && (
        <div className="flex flex-wrap justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={offset === 0}
            onClick={() => setOffsets(offsets.slice(0, -1))}
          >
            {t("previousPage")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={current.nextOffset === null}
            onClick={() => {
              if (current.nextOffset !== null)
                setOffsets([...offsets, current.nextOffset]);
            }}
          >
            {t("loadMore")}
          </Button>
        </div>
      )}
    </fieldset>
  );
}
