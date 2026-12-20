"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ChevronDownIcon, FunnelIcon } from "@heroicons/react/24/outline";
import { Badge } from "./Badge";
import { useNumberFormat } from "@/hooks/useNumberFormat";

/**
 * Shared presentation; each list owns its filters and request identity.
 *
 * `chips` are the active-filter pills. Below `lg` they wrap onto their own line
 * under the header and show only while the panel is collapsed; from `lg` up
 * they sit on the header row beside the title and stay visible when the panel
 * is expanded. They are rendered once and moved with CSS, so each remove
 * button exists a single time in the accessibility tree.
 *
 * With chips, Show/Hide stays at the far right on desktop: the title button
 * cannot hold the chips (nothing interactive goes inside a button), so from
 * `lg` up its own Show/Hide label is hidden and a second, mouse-only copy sits
 * after the chips. That copy is `aria-hidden` and out of the tab order; the
 * title button, which carries `aria-expanded`, stays the one toggle for the
 * keyboard and assistive technology.
 */
const TOGGLE_CLASS =
  "items-center gap-1 text-sm font-medium text-blue-600 dark:text-blue-400";

export function FilterPanelHeader({
  expanded,
  count,
  onToggle,
  onClear,
  chips,
}: {
  expanded: boolean;
  count: number;
  onToggle: () => void;
  onClear: () => void;
  chips?: ReactNode;
}) {
  const t = useTranslations("transactions");
  const { formatNumber } = useNumberFormat();
  const hasChips = chips != null && chips !== false;
  const toggleContent = (
    <>
      {expanded ? t("filter.panel.hide") : t("filter.panel.show")}
      <ChevronDownIcon
        aria-hidden="true"
        className={`w-4 h-4 transition-transform motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`}
      />
    </>
  );
  return (
    <div
      className={`ui-filter-head flex items-center justify-between ${
        hasChips ? "flex-wrap gap-x-4 gap-y-3" : "gap-4"
      }`}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className={`flex flex-1 min-w-0 items-center gap-2 min-h-10 text-left focus-visible:ring-2 focus-visible:ring-blue-500 rounded ${
          hasChips ? "lg:flex-none" : ""
        }`}
      >
        <FunnelIcon aria-hidden="true" className="ui-filter-icon w-5 h-5 text-gray-500 dark:text-gray-400 shrink-0" />
        <span className="ui-filter-title text-sm font-medium text-gray-900 dark:text-gray-100">
          {t("filter.panel.title")}
        </span>
        {count > 0 && <Badge variant="blue">{formatNumber(count, 0)}</Badge>}
        <span className={`ui-filter-toggle ml-auto flex ${hasChips ? "lg:hidden" : ""} ${TOGGLE_CLASS}`}>
          {toggleContent}
        </span>
      </button>
      {hasChips && (
        <div
          role="presentation"
          data-testid="filter-panel-chips"
          onClick={(e) => e.stopPropagation()}
          className={`${expanded ? "hidden lg:flex" : "flex"} order-last basis-full grow gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap sm:overflow-visible lg:order-none lg:basis-0 lg:min-w-0 lg:pb-0`}
        >
          {chips}
        </div>
      )}
      {hasChips && (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="filter-panel-toggle-desktop"
          onClick={onToggle}
          className={`ui-filter-toggle hidden lg:flex min-h-10 rounded ${TOGGLE_CLASS}`}
        >
          {toggleContent}
        </button>
      )}
      {count > 0 && (
        <button
          type="button"
          onClick={onClear}
          className="min-h-10 text-xs font-medium text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
        >
          {t("filter.panel.clear")}
        </button>
      )}
    </div>
  );
}
