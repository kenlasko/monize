"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import toast from "react-hot-toast";
import {
  MultiSelect,
  type MultiSelectOption,
} from "@/components/ui/MultiSelect";
import { categoriesApi } from "@/lib/categories";
import { getErrorMessage } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import type { Category, CategoryTaxLine } from "@/types/category";
import {
  MAX_CATEGORY_TAX_LINE_PAYEES,
  MAX_CATEGORY_TAX_LINE_TAGS,
  payeeRuleFromSelection,
} from "@/components/categories/categoryFormSchema";

const logger = createLogger("TaxLineCategoryTags");

/** One of a category's links to the line, with the name it is listed under. */
export interface TaxLineCategoryLink {
  category: Category;
  /** "Parent: Child". */
  name: string;
  link: CategoryTaxLine;
}

interface TaxLineCategoryTagsProps {
  /** Every category's link to this line (a category on two copies has two). */
  links: TaxLineCategoryLink[];
  tagOptions: MultiSelectOption[];
  /** The user's payees, for the ones a link counts or leaves out (issue #3044). */
  payeeOptions: MultiSelectOption[];
  /** The category as the server saved it, so the manager's list stays current. */
  onSaved: (category: Category) => void;
}

const tagKey = (ids: readonly string[] | undefined) =>
  [...(ids ?? [])].sort().join(",");

/** A link's payee rule as one comparable key; `any` names no payee. */
const payeeKey = (link: CategoryTaxLine) => {
  const mode = link.payeeMode ?? "any";
  return mode === "any" || (link.payeeIds ?? []).length === 0
    ? "any"
    : `${mode}:${tagKey(link.payeeIds)}`;
};

/** What one save changes on the link: its tags, or its payee rule. */
type LinkPatch =
  | Pick<CategoryTaxLine, "requiredTagIds">
  | Pick<CategoryTaxLine, "payeeMode" | "payeeIds">;

const sameLink = (a: CategoryTaxLine, b: CategoryTaxLine) =>
  a.taxFormId === b.taxFormId &&
  (a.taxFormLineId ?? null) === (b.taxFormLineId ?? null) &&
  (a.taxFormCopy ?? null) === (b.taxFormCopy ?? null);

/**
 * Tools > Taxes > Tax forms & lines: the categories on one line, each with
 * the tags it requires there (issue #3021) and the payees it counts there
 * (issue #3044). The same settings as the category form's tax line row: a
 * category counts on the line only for a transaction or split line carrying
 * one of its tags (every transaction when none is set) and paid to a payee
 * its rule admits. A change saves at once through the category update,
 * sending only this link's tags and payees: the category's other links are
 * sent without theirs, which the server keeps as stored, and the links as
 * read go with it as the expected list, so a change made elsewhere in
 * between is refused rather than undone.
 */
export function TaxLineCategoryTags({
  links,
  tagOptions,
  payeeOptions,
  onSaved,
}: TaxLineCategoryTagsProps) {
  const t = useTranslations("taxes.forms");
  const [savingKey, setSavingKey] = useState<string | null>(null);

  if (links.length === 0) {
    return (
      <p className="text-sm text-gray-500 dark:text-gray-400">
        {t("lineCategories.none")}
      </p>
    );
  }

  const save = async (
    entry: TaxLineCategoryLink,
    key: string,
    patch: LinkPatch,
  ) => {
    // The server refuses more; say so here rather than send a request it refuses.
    if (
      "requiredTagIds" in patch &&
      (patch.requiredTagIds ?? []).length > MAX_CATEGORY_TAX_LINE_TAGS
    ) {
      toast.error(
        t("lineCategories.tooManyTags", { max: MAX_CATEGORY_TAX_LINE_TAGS }),
      );
      return;
    }
    if (
      "payeeIds" in patch &&
      (patch.payeeIds ?? []).length > MAX_CATEGORY_TAX_LINE_PAYEES
    ) {
      toast.error(
        t("lineCategories.tooManyPayees", {
          max: MAX_CATEGORY_TAX_LINE_PAYEES,
        }),
      );
      return;
    }
    setSavingKey(key);
    try {
      // The category's links as stored now, so a link added or removed
      // elsewhere since the page loaded is not undone.
      const current = await categoriesApi.getById(entry.category.id);
      const stored = current.taxLines ?? [];
      const storedLink = stored.find((link) => sameLink(link, entry.link));
      if (!storedLink) {
        toast.error(t("lineCategories.gone", { name: entry.name }));
        onSaved(current);
        return;
      }
      // The picker's change is over the tags and payees this page loaded; if
      // they were changed elsewhere since, saving would undo that change.
      if (
        tagKey(storedLink.requiredTagIds) !==
          tagKey(entry.link.requiredTagIds) ||
        payeeKey(storedLink) !== payeeKey(entry.link)
      ) {
        toast.error(t("lineCategories.changed", { name: entry.name }));
        onSaved(current);
        return;
      }
      const saved = await categoriesApi.update(entry.category.id, {
        // Refused (409), nothing written, if the links changed after this read.
        expectedTaxLines: stored,
        taxLines: stored.map((link) =>
          sameLink(link, entry.link)
            ? { ...link, ...patch }
            : {
                taxFormId: link.taxFormId,
                taxFormLineId: link.taxFormLineId,
                taxFormCopy: link.taxFormCopy,
              },
        ),
      });
      onSaved(saved);
      toast.success(t("lineCategories.saved", { name: entry.name }));
    } catch (error) {
      logger.error(error);
      toast.error(getErrorMessage(error, t("lineCategories.saveFailed")));
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <ul className="space-y-3" aria-label={t("lineCategories.heading")}>
      {links.map((entry) => {
        const key = `${entry.category.id}|${entry.link.taxFormCopy ?? ""}`;
        const payeeMode = entry.link.payeeMode ?? "any";
        const label = entry.link.taxFormCopy
          ? t("lineCategories.nameWithCopy", {
              name: entry.name,
              copy: entry.link.taxFormCopy,
            })
          : entry.name;
        return (
          <li key={key} className="space-y-1">
            <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
              {label}
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <MultiSelect
                ariaLabel={t("lineCategories.tagsAria", { name: label })}
                placeholder={t("lineCategories.anyTransaction")}
                options={tagOptions}
                value={entry.link.requiredTagIds ?? []}
                onChange={(tagIds) =>
                  save(entry, key, { requiredTagIds: tagIds })
                }
                disabled={savingKey !== null}
              />
              <MultiSelect
                ariaLabel={t("lineCategories.payeesAria", { name: label })}
                placeholder={t("lineCategories.anyPayee")}
                options={payeeOptions}
                value={payeeMode === "any" ? [] : (entry.link.payeeIds ?? [])}
                exclude={payeeMode === "except"}
                onSelectionChange={(values, exclude) => {
                  const rule = payeeRuleFromSelection(values, exclude);
                  // "All payees" with none unticked is every payee: saved as any.
                  save(
                    entry,
                    key,
                    rule.payeeIds.length === 0
                      ? { payeeMode: "any", payeeIds: [] }
                      : rule,
                  );
                }}
                allLabel={t("lineCategories.anyPayee")}
                allExceptLabel={(count) =>
                  t("lineCategories.allPayeesExcept", { count })
                }
                allExcludedLabel={t("lineCategories.noPayee")}
                maxSelected={MAX_CATEGORY_TAX_LINE_PAYEES}
                disabled={savingKey !== null}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
