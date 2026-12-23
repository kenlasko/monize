"use client";

import { useCallback, useState } from "react";
import toast from "react-hot-toast";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useDateFormat } from "@/hooks/useDateFormat";
import { getErrorMessage } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { sharedEntryHref } from "@/lib/shared-link";
import { sharedExpensesApi } from "@/lib/shared-expenses";
import type { SharedTransactionLink } from "@/types/shared-expense";
import { useLinkAmountText } from "./SharedLinkTransactionFacts";

const logger = createLogger("SharedLinkedEntrySummary");

/** Follows a link through the host, which may ask about unsaved changes first. */
export function followThrough(
  href: string,
  onNavigate: ((href: string) => void) | undefined,
) {
  return (event: React.MouseEvent) => {
    if (
      !onNavigate ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    onNavigate(href);
  };
}

/**
 * The shared expense a transaction is linked to, seen from the transaction: the
 * group, title, date, state and the reader's own amount, with Open and Unlink.
 * Neither amount is compared with the transaction's (design D6).
 */
export function SharedLinkedEntrySummary({
  link,
  onUnlinked,
  onNavigate,
}: {
  link: SharedTransactionLink;
  onUnlinked: () => void;
  onNavigate?: (href: string) => void;
}) {
  const t = useTranslations("sharedExpenses");
  const { formatDate } = useDateFormat();
  const amountText = useLinkAmountText();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  // Stable, so Back still closes the dialog after a re-render.
  const cancel = useCallback(() => setConfirming(false), []);
  const entry = link.entry;
  const href = sharedEntryHref(link.groupId, link.entryId);
  const own = entry ? Number(entry.ownAmount) : 0;

  const unlink = async () => {
    setConfirming(false);
    setBusy(true);
    try {
      await sharedExpensesApi.unlinkTransaction(link.id);
      toast.success(t("linkRemoved"));
      onUnlinked();
    } catch (cause) {
      logger.error(cause);
      toast.error(getErrorMessage(cause, t("linkRemoveFailed")));
    } finally {
      setBusy(false);
    }
  };

  return (
    // The facts and the buttons share a line, and wrap where it is too narrow.
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      {entry ? (
        <div className="min-w-0 flex-1 basis-60 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 break-words font-medium text-gray-900 dark:text-gray-100">
              {link.title}
            </span>
            <Badge variant={entry.state === "POSTED" ? "green" : "amber"}>
              {t(entry.state)}
            </Badge>
          </div>
          <div className="flex flex-wrap gap-x-3">
            <span className="min-w-0 break-words text-gray-500 dark:text-gray-400">
              {t("linkEntryMeta", {
                group: entry.groupName,
                date: formatDate(entry.date),
                type: t(entry.type),
              })}
            </span>
            <span>
              {own === 0
                ? t("linkOwnNothing")
                : t(own < 0 ? "linkOwnPaid" : "linkOwnReceived", {
                    amount: amountText(Math.abs(own), entry.currencyCode),
                  })}
            </span>
          </div>
        </div>
      ) : (
        <p className="min-w-0 flex-1 basis-60 text-sm">
          {t("linkUnavailable")}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {entry && (
          <ButtonLink
            href={href}
            size="sm"
            variant="outline"
            onClick={followThrough(href, onNavigate)}
          >
            {t("linkOpen")}
          </ButtonLink>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => setConfirming(true)}
        >
          {t("linkRemove")}
        </Button>
      </div>
      <ConfirmDialog
        isOpen={confirming}
        pushHistory
        variant="warning"
        title={t("linkRemoveTitle")}
        message={t("linkRemoveConfirm")}
        confirmLabel={t("linkRemove")}
        onCancel={cancel}
        onConfirm={() => void unlink()}
      />
    </div>
  );
}
