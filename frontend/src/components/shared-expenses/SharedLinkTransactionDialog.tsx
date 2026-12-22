"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { Modal } from "@/components/ui/Modal";
import { Select } from "@/components/ui/Select";
import { useDateFormat } from "@/hooks/useDateFormat";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useReportData } from "@/hooks/useReportData";
import { accountsApi } from "@/lib/accounts";
import { shiftDate } from "@/lib/calendar-month";
import { sharedExpensesApi } from "@/lib/shared-expenses";
import type { SharedEntry, SharedLinkTransaction } from "@/types/shared-expense";
import {
  SharedLinkTransactionFacts,
  useLinkAmountText,
  useLinkTransactionName,
} from "./SharedLinkTransactionFacts";
import { SharedError } from "./SharedPrimitives";

/** How far "Search a Wider Period" moves each end of the dates searched. */
const WIDEN_DAYS = 365;

/**
 * The reader's own transactions that could be linked to an entry. The server
 * filters, orders (closest first) and pages them with the same rule that
 * accepts a link, so nothing here is filtered or sorted again: a client-side
 * filter would leave short pages while later ones hold matches.
 *
 * The dates start empty, which lets the server search around the entry; the
 * fields and the empty state show the window it answered with.
 */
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
  const [draft, setDraft] = useState("");
  const search = useDebouncedValue(draft.trim(), 300);
  const [filters, setFilters] = useState({
    accountId: "",
    startDate: "",
    endDate: "",
    // The pages walked so far, the last one shown: the server names each next
    // offset, so going back returns to one it gave.
    offsets: [0],
  });
  const offset = filters.offsets[filters.offsets.length - 1];
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<unknown>(null);
  const key = JSON.stringify({ entryId: entry.id, search, ...filters });
  const candidates = useReportData(
    () =>
      sharedExpensesApi.transactionCandidates(groupId, entry.id, {
        search: search || undefined,
        accountId: filters.accountId || undefined,
        startDate: filters.startDate || undefined,
        endDate: filters.endDate || undefined,
        offset: offset || undefined,
      }),
    [key],
    { requestKey: key },
  );
  const accounts = useReportData(() => accountsApi.getAll(true), []);
  const current =
    candidates.dataKey === key &&
    !candidates.isLoading &&
    !candidates.error &&
    search === draft.trim()
      ? candidates.data
      : null;
  const from = filters.startDate || candidates.data?.startDate || "";
  const to = filters.endDate || candidates.data?.endDate || "";
  const reversed =
    !!filters.startDate &&
    !!filters.endDate &&
    filters.startDate > filters.endDate;
  const busy = linkingId !== null;
  // Refused here rather than by withholding `onClose`: a refused Back puts its
  // history entry back, which an absent `onClose` does not.
  const stayWhileLinking = useCallback(() => !busy, [busy]);
  const narrow = (patch: Partial<typeof filters>) =>
    setFilters((previous) => ({ ...previous, offsets: [0], ...patch }));

  const link = async (row: SharedLinkTransaction) => {
    if (busy) return;
    setLinkingId(row.transactionId);
    setLinkError(null);
    try {
      await sharedExpensesApi.linkTransaction(
        groupId,
        entry.id,
        row.transactionId,
      );
      onLinked();
    } catch (cause) {
      setLinkError(cause);
      setLinkingId(null);
    }
  };

  let list;
  if (reversed) {
    list = (
      <p role="alert" className="text-sm text-red-600 dark:text-red-400">
        {t("linkRangeReversed")}
      </p>
    );
  } else if (candidates.error) {
    list = <SharedError error={candidates.error} retry={candidates.reload} />;
  } else if (!current) {
    list = <LoadingSpinner />;
  } else if (current.items.length === 0) {
    list = (
      <EmptyState
        className="py-4"
        title={t("linkNoCandidates", {
          from: formatDate(current.startDate),
          to: formatDate(current.endDate),
        })}
        description={t("linkNoCandidatesHelp")}
        action={
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              narrow({
                startDate: shiftDate(current.startDate, -WIDEN_DAYS),
                endDate: shiftDate(current.endDate, WIDEN_DAYS),
              })
            }
          >
            {t("linkWiden")}
          </Button>
        }
      />
    );
  } else {
    list = (
      <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
        {current.items.map((row) => (
          <li
            key={row.transactionId}
            className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:gap-4"
          >
            <SharedLinkTransactionFacts row={row} />
            <Button
              size="sm"
              variant="outline"
              className="w-full sm:w-auto"
              isLoading={linkingId === row.transactionId}
              disabled={busy}
              aria-label={t("linkThis", {
                name: nameOf(row),
                date: formatDate(row.date),
                amount: amountText(row.amount, row.currencyCode),
              })}
              onClick={() => void link(row)}
            >
              {t("linkButton")}
            </Button>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <Modal
      isOpen
      pushHistory
      title={t("linkTransaction")}
      description={t("linkPickerHelp")}
      descriptionLearnMore="sharedExpenseLinks"
      padding="md"
      maxWidth="2xl"
      onBeforeClose={stayWhileLinking}
      onClose={onClose}
      footer={
        <Button variant="outline" disabled={busy} onClick={onClose}>
          {t("cancel")}
        </Button>
      }
    >
      <div className="space-y-4">
        <Input
          type="search"
          aria-label={t("linkSearch")}
          placeholder={t("linkSearch")}
          value={draft}
          maxLength={200}
          autoComplete="off"
          onChange={(event) => {
            setDraft(event.target.value);
            narrow({});
          }}
        />
        <div className="grid gap-3 sm:grid-cols-3">
          <Select
            label={t("linkAccount")}
            value={filters.accountId}
            options={[
              { value: "", label: t("all") },
              ...(accounts.data ?? [])
                .filter((account) => !account.isJoint && !account.managedPurpose)
                .map((account) => ({ value: account.id, label: account.name })),
            ]}
            onChange={(event) => narrow({ accountId: event.target.value })}
          />
          <DateInput
            label={t("linkFromDate")}
            value={from}
            onDateChange={(startDate) => narrow({ startDate })}
          />
          <DateInput
            label={t("linkToDate")}
            value={to}
            onDateChange={(endDate) => narrow({ endDate })}
          />
        </div>
        <SharedError
          error={accounts.error}
          title={t("linkAccountsFailed")}
          retry={accounts.reload}
        />
        <SharedError error={linkError} />
        {list}
        {current && (offset > 0 || current.nextOffset !== null) && (
          <div className="flex flex-wrap justify-between gap-2">
            <Button
              variant="outline"
              disabled={busy || offset === 0}
              onClick={() =>
                setFilters({
                  ...filters,
                  offsets: filters.offsets.slice(0, -1),
                })
              }
            >
              {t("previousPage")}
            </Button>
            <Button
              variant="outline"
              disabled={busy || current.nextOffset === null}
              onClick={() => {
                if (current.nextOffset === null) return;
                setFilters({
                  ...filters,
                  offsets: [...filters.offsets, current.nextOffset],
                });
              }}
            >
              {t("loadMore")}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
