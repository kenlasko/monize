"use client";

import { useTranslations } from "next-intl";
import { LinkIcon } from "@heroicons/react/24/outline";

/** The mark an entry carries while the reader has transactions linked to it. */
export function SharedLinkMarker({ count }: { count: number | undefined }) {
  const t = useTranslations("sharedExpenses");
  if (count === undefined || count === 0) return null;
  const label = t("linkMarker", { count });
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="ml-2 inline-flex align-middle text-gray-600 dark:text-gray-300"
    >
      <LinkIcon className="h-4 w-4" aria-hidden="true" />
    </span>
  );
}
