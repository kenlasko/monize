"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { Input } from "@/components/ui/Input";
import { LinkifiedText } from "@/components/ui/LinkifiedText";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { Modal } from "@/components/ui/Modal";
import { useDateFormat } from "@/hooks/useDateFormat";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useNumberFormat } from "@/hooks/useNumberFormat";
import { API_MAX_PAGE_LIMIT } from "@/lib/api-page-limits";
import { calendarDaysBetween, shiftDate } from "@/lib/calendar-month";
import { getErrorMessage } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { transactionsApi } from "@/lib/transactions";
import { isLinkablePurchase, warrantiesApi } from "@/lib/warranties";
import { useAuthStore } from "@/store/authStore";
import type { Transaction } from "@/types/transaction";
import type { Warranty } from "@/types/warranty";

const logger = createLogger("WarrantyLinkTransactionDialog");

/**
 * The default range around the warranty's purchase date: the receipt
 * matcher's window, since a card charge posts on the day or a little after it.
 */
export const LINK_PICK_DAYS_BEFORE = 3;
export const LINK_PICK_DAYS_AFTER = 14;
/** One bounded page at the app's page size; a longer list is narrowed with the search box or the dates, not paged. */
export const LINK_PICK_PAGE_SIZE = API_MAX_PAGE_LIMIT;
/** How long the typed search rests before it becomes a request. */
export const LINK_PICK_SEARCH_DEBOUNCE_MS = 300;

/** What one request asked for, and what it answered: `rows === null` is a request that failed. */
interface Answer {
  key: string;
  rows: Transaction[] | null;
  hasMore: boolean;
}

interface WarrantyLinkTransactionDialogProps {
  warranty: Pick<Warranty, "id" | "purchaseDate" | "linkedTransaction">;
  onClose: () => void;
  /** The link is saved; the page reads the warranty again. */
  onLinked: (updated: Warranty) => void;
}

/**
 * "Link Transaction" on a warranty's detail page: the reader's transactions in
 * a date range around the warranty's purchase date, nearest that date first,
 * narrowed by a search as the reader types, each with a Link button that sets the warranty's
 * `transactionId` (issue #2595). The range is the reader's to change, since
 * the charge may have posted well outside it.
 *
 * The list belongs to the request that produced it (`Answer.key`): a slow
 * answer for an earlier range or search is never drawn under a newer one, and
 * a failed read is an error, never "no transactions". The purchase the
 * warranty already links to is not offered again.
 */
export function WarrantyLinkTransactionDialog({
  warranty,
  onClose,
  onLinked,
}: WarrantyLinkTransactionDialogProps) {
  const t = useTranslations("warranties");
  const tc = useTranslations("common");
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();
  const userId = useAuthStore((s) => s.user?.id);

  const [from, setFrom] = useState(() =>
    shiftDate(warranty.purchaseDate, -LINK_PICK_DAYS_BEFORE),
  );
  const [to, setTo] = useState(() =>
    shiftDate(warranty.purchaseDate, LINK_PICK_DAYS_AFTER),
  );
  const rangeReady = from !== "" && to !== "" && from <= to;
  const rangeReversed = from !== "" && to !== "" && from > to;

  const [draft, setDraft] = useState("");
  const search = useDebouncedValue(draft.trim(), LINK_PICK_SEARCH_DEBOUNCE_MS);
  const [answer, setAnswer] = useState<Answer | null>(null);
  // Bumped by the retry button; each value is one request.
  const [attempt, setAttempt] = useState(0);
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);

  const key = `${from}|${to}|${search}|${attempt}`;

  useEffect(() => {
    if (!rangeReady) return;
    let cancelled = false;
    transactionsApi
      .getAll({
        startDate: from,
        endDate: to,
        limit: LINK_PICK_PAGE_SIZE,
        ...(search !== "" ? { search } : {}),
      })
      .then((page) => {
        if (!cancelled)
          setAnswer({ key, rows: page.data, hasMore: page.pagination.hasMore });
      })
      .catch((error) => {
        if (cancelled) return;
        logger.error(error);
        setAnswer({ key, rows: null, hasMore: false });
      });
    return () => {
      cancelled = true;
    };
  }, [from, to, search, key, rangeReady]);

  const current =
    rangeReady && answer !== null && answer.key === key ? answer : null;
  const currentLinkId = warranty.linkedTransaction?.id ?? null;
  // Nearest the warranty's purchase date first, the likeliest purchase at the
  // top; a tie keeps the register's own order.
  const linkable = useMemo(() => {
    const distance = (row: Transaction) =>
      Math.abs(
        calendarDaysBetween(
          warranty.purchaseDate,
          row.transactionDate.slice(0, 10),
        ),
      );
    return (current?.rows ?? [])
      .filter(
        (row) => row.id !== currentLinkId && isLinkablePurchase(row, userId),
      )
      .map((row, index) => ({ row, index, distance: distance(row) }))
      .sort((a, b) => a.distance - b.distance || a.index - b.index)
      .map(({ row }) => row);
  }, [current, currentLinkId, userId, warranty.purchaseDate]);

  const link = async (transactionId: string) => {
    if (linkingId !== null) return;
    setLinkingId(transactionId);
    setLinkError(null);
    try {
      const updated = await warrantiesApi.update(warranty.id, {
        transactionId,
      });
      onLinked(updated);
    } catch (error) {
      setLinkError(getErrorMessage(error, t("detail.link.failed")));
      setLinkingId(null);
    }
  };

  let list;
  if (rangeReversed) {
    list = (
      <p role="alert" className="text-sm text-red-600 dark:text-red-400">
        {t("detail.link.rangeReversed")}
      </p>
    );
  } else if (!rangeReady) {
    list = (
      <p className="text-sm text-gray-500 dark:text-gray-400">
        {t("detail.link.rangeIncomplete")}
      </p>
    );
  } else if (current === null) {
    list = <LoadingSpinner text={t("detail.link.loading")} />;
  } else if (current.rows === null) {
    list = (
      <div role="alert" className="space-y-2">
        <p className="text-sm text-red-600 dark:text-red-400">
          {t("detail.link.loadFailed")}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setAttempt((n) => n + 1)}
        >
          {t("detail.retry")}
        </Button>
      </div>
    );
  } else if (linkable.length === 0) {
    // A full page whose rows were all left out is not an empty range: the
    // purchase may be past the page, so the reader is told to narrow it.
    let empty =
      search === "" ? t("detail.link.empty") : t("detail.link.emptySearch");
    if (current.hasMore)
      empty = t("detail.link.hasMore", { count: LINK_PICK_PAGE_SIZE });
    list = <p className="text-sm text-gray-500 dark:text-gray-400">{empty}</p>;
  } else {
    list = (
      <>
        <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
          {linkable.map((row) => {
            const date = formatDate(row.transactionDate);
            const payee =
              row.payeeName ??
              row.payee?.name ??
              t("detail.transaction.noPayee");
            const amount = formatCurrency(Number(row.amount), row.currencyCode);
            return (
              <li
                key={row.id}
                className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 text-sm">
                  <div className="break-words font-medium text-gray-900 dark:text-gray-100">
                    {t("detail.link.row", { date, payee, amount })}
                  </div>
                  {row.description && (
                    <div className="break-words text-gray-500 dark:text-gray-400">
                      <LinkifiedText text={row.description} />
                    </div>
                  )}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  isLoading={linkingId === row.id}
                  disabled={linkingId !== null}
                  aria-label={t("detail.link.linkRow", { date, payee, amount })}
                  onClick={() => void link(row.id)}
                >
                  {t("detail.link.linkButton")}
                </Button>
              </li>
            );
          })}
        </ul>
        {current.hasMore && (
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {t("detail.link.hasMore", { count: LINK_PICK_PAGE_SIZE })}
          </p>
        )}
      </>
    );
  }

  return (
    <Modal
      isOpen
      title={
        currentLinkId === null
          ? t("detail.link.title")
          : t("detail.link.changeTitle")
      }
      description={t("detail.link.help")}
      padding="none"
      className="p-6"
      maxWidth="lg"
      onClose={linkingId !== null ? undefined : onClose}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <DateInput
            id="warranty-link-from"
            label={t("detail.link.fromLabel")}
            value={from}
            onDateChange={(date) => setFrom(date)}
          />
          <DateInput
            id="warranty-link-to"
            label={t("detail.link.toLabel")}
            value={to}
            onDateChange={(date) => setTo(date)}
          />
        </div>
        <Input
          id="warranty-link-search"
          type="search"
          aria-label={t("detail.link.searchPlaceholder")}
          value={draft}
          maxLength={200}
          autoComplete="off"
          placeholder={t("detail.link.searchPlaceholder")}
          onChange={(e) => setDraft(e.target.value)}
        />
        {linkError !== null && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {linkError}
          </p>
        )}
        {list}
        <div className="flex justify-end pt-4">
          <Button
            type="button"
            variant="outline"
            disabled={linkingId !== null}
            onClick={onClose}
          >
            {tc("cancel")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
