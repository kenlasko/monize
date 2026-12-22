"use client";

import { useCallback, useState, type ReactNode } from "react";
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
import { shiftDate } from "@/lib/calendar-month";
import { SharedError } from "./SharedPrimitives";

/** How far "Search a Wider Period" moves each end of the dates searched. */
const WIDEN_DAYS = 365;

export interface LinkPickerQuery {
  search?: string;
  /** The one narrowing choice of this picker (an account, a group). */
  filterId?: string;
  startDate?: string;
  endDate?: string;
  offset?: number;
}

export interface LinkPickerPage<T> {
  items: T[];
  nextOffset: number | null;
  /** The dates the server searched. */
  startDate: string;
  endDate: string;
}

export interface LinkPickerFilter {
  label: string;
  options: { value: string; label: string }[];
  /** The choices could not be loaded: said so, the list itself still works. */
  error: unknown;
  errorTitle: string;
  retry: () => void;
}

/**
 * The picker both sides of a link use. The server filters, orders (closest
 * first) and pages the candidates with the same rule that accepts a link, so
 * nothing here is filtered or sorted again: a client-side filter would leave
 * short pages while later ones hold matches.
 *
 * The dates start empty, which lets the server search around the record; the
 * fields and the empty state show the window it answered with.
 */
export function SharedLinkPickerDialog<T>({
  requestId,
  title,
  description,
  searchLabel,
  filter,
  load,
  rowKey,
  renderRow,
  rowLabel,
  link,
  emptyTitle,
  emptyHelp,
  onClose,
  onLinked,
}: {
  /** The record being linked: a list answered for another one is not shown. */
  requestId: string;
  title: string;
  description: string;
  searchLabel: string;
  filter: LinkPickerFilter;
  load: (query: LinkPickerQuery) => Promise<LinkPickerPage<T>>;
  rowKey: (row: T) => string;
  renderRow: (row: T) => ReactNode;
  /** The accessible name of a row's Link button. */
  rowLabel: (row: T) => string;
  link: (row: T) => Promise<unknown>;
  emptyTitle: (from: string, to: string) => string;
  emptyHelp: string;
  onClose: () => void;
  onLinked: () => void;
}) {
  const t = useTranslations("sharedExpenses");
  const { formatDate } = useDateFormat();
  const [draft, setDraft] = useState("");
  const search = useDebouncedValue(draft.trim(), 300);
  const [filters, setFilters] = useState({
    filterId: "",
    startDate: "",
    endDate: "",
    // The pages walked so far, the last one shown: the server names each next
    // offset, so going back returns to one it gave.
    offsets: [0],
  });
  const offset = filters.offsets[filters.offsets.length - 1];
  const [linkingKey, setLinkingKey] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<unknown>(null);
  const key = JSON.stringify({ requestId, search, ...filters });
  const candidates = useReportData(
    () =>
      load({
        search: search || undefined,
        filterId: filters.filterId || undefined,
        startDate: filters.startDate || undefined,
        endDate: filters.endDate || undefined,
        offset: offset || undefined,
      }),
    [key],
    { requestKey: key },
  );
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
  const busy = linkingKey !== null;
  // Refused here rather than by withholding `onClose`: a refused Back puts its
  // history entry back, which an absent `onClose` does not.
  const stayWhileLinking = useCallback(() => !busy, [busy]);
  const narrow = (patch: Partial<typeof filters>) =>
    setFilters((previous) => ({ ...previous, offsets: [0], ...patch }));

  const choose = async (row: T) => {
    if (busy) return;
    setLinkingKey(rowKey(row));
    setLinkError(null);
    try {
      await link(row);
      onLinked();
    } catch (cause) {
      setLinkError(cause);
      setLinkingKey(null);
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
        title={emptyTitle(
          formatDate(current.startDate),
          formatDate(current.endDate),
        )}
        description={emptyHelp}
        action={
          <Button
            type="button"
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
            key={rowKey(row)}
            className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:gap-4"
          >
            {renderRow(row)}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="w-full sm:w-auto"
              isLoading={linkingKey === rowKey(row)}
              disabled={busy}
              aria-label={rowLabel(row)}
              onClick={() => void choose(row)}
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
      title={title}
      description={description}
      descriptionLearnMore="sharedExpenseLinks"
      padding="md"
      maxWidth="2xl"
      onBeforeClose={stayWhileLinking}
      onClose={onClose}
      footer={
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
          {t("cancel")}
        </Button>
      }
    >
      <div className="space-y-4">
        <Input
          type="search"
          aria-label={searchLabel}
          placeholder={searchLabel}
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
            label={filter.label}
            value={filters.filterId}
            options={[{ value: "", label: t("all") }, ...filter.options]}
            onChange={(event) => narrow({ filterId: event.target.value })}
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
          error={filter.error}
          title={filter.errorTitle}
          retry={filter.retry}
        />
        <SharedError error={linkError} />
        {list}
        {current && (offset > 0 || current.nextOffset !== null) && (
          <div className="flex flex-wrap justify-between gap-2">
            <Button
              type="button"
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
              type="button"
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
