"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { LinkIcon, LinkSlashIcon } from "@heroicons/react/24/outline";
import { Badge } from "@/components/ui/Badge";
import { STOP_ROW_PRESS } from "@/components/transactions/RegisterRowActions";
import { isOwnTransaction, sharedEntryHref } from "@/lib/shared-link";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/store/authStore";
import type { Transaction } from "@/types/transaction";

/**
 * The mark a register row carries while its transaction is linked to a shared
 * expense, beside the delivery pill. It opens the entry; a link whose entry can
 * no longer be opened says so rather than reading as not linked. The link is
 * private to the reader (SE-015), so a delegate and another owner's row draw
 * nothing. The caller renders it only when `transaction.sharedLink` is there.
 */
export function SharedLinkBadge({
  transaction,
  className,
}: {
  transaction: Pick<Transaction, "userId" | "sharedLink">;
  className?: string;
}) {
  const t = useTranslations("sharedExpenses");
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const actingAsUserId = useAuthStore((s) => s.actingAsUserId);
  const link = transaction.sharedLink;
  if (!link || !isOwnTransaction(transaction, userId, actingAsUserId))
    return null;

  // A phone row has no width to spare for a word: the payee would be cut to a
  // few letters, so both marks are an icon below `sm`.
  if (link.title === null) {
    return (
      <Badge
        variant="gray"
        // A name on a plain span is ignored, and below `sm` it is all there is.
        role="img"
        data-testid="shared-link-badge"
        aria-label={t("linkBadgeUnavailableLabel")}
        title={t("linkBadgeUnavailableLabel")}
        className={cn("shrink-0", className)}
      >
        <LinkSlashIcon className="h-3.5 w-3.5 sm:hidden" aria-hidden="true" />
        <span className="max-sm:hidden">{t("linkBadgeUnavailable")}</span>
      </Badge>
    );
  }

  const label = t("linkBadgeNamed", { title: link.title });
  return (
    <Badge
      as={Link}
      href={sharedEntryHref(link.groupId, link.entryId)}
      variant="purple"
      data-testid="shared-link-badge"
      aria-label={label}
      title={label}
      className={cn(
        "shrink-0 not-italic hover:underline focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none",
        className,
      )}
      onClick={(event: React.MouseEvent) => event.stopPropagation()}
      {...STOP_ROW_PRESS}
    >
      <LinkIcon className="h-3.5 w-3.5 sm:hidden" aria-hidden="true" />
      <span className="max-sm:hidden">{t("linkBadge")}</span>
    </Badge>
  );
}
