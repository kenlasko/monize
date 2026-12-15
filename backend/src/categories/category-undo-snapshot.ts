import { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import { findAbbreviationHolder } from "../common/abbreviation-namespace";
import { Category } from "./entities/category.entity";
import type {
  ClearedTaxLineKey,
  DescendantTaxFields,
} from "./category-classification";
import {
  budgetMarkFits,
  taxTreatmentFits,
  treatmentTakesPercentage,
  type BudgetMark,
  type TaxTreatment,
} from "./category-tax.types";
import type { CategoryType } from "./category-type.util";
import {
  type CategoryTaxLineInput,
  type CategoryTaxLineRef,
  copyTaxLines,
  distinctTaxLines,
  normalizeTaxLines,
  TAX_LINE_PAYEE_MODES,
  type TaxLinePayeeMode,
  taxLineKey,
} from "./category-tax-line.types";
import { liveTaxLines, replaceCategoryTaxLines } from "./category-tax-lines";

/**
 * The group, mark, abbreviation and tax columns an undo of a category edit or
 * delete writes back, beside the long-standing name, type and parent fields.
 * One list, so the create, update and delete snapshots cannot drift apart.
 */
export function categoryAttributeSnapshot(
  category: Pick<
    Category,
    | "categoryGroupId"
    | "budgetMark"
    | "abbreviation"
    | "taxInclude"
    | "taxTreatment"
    | "taxPercentage"
    | "taxLines"
  >,
): Record<string, unknown> {
  return {
    categoryGroupId: category.categoryGroupId,
    budgetMark: category.budgetMark,
    abbreviation: category.abbreviation,
    taxInclude: category.taxInclude,
    taxTreatment: category.taxTreatment,
    taxPercentage: category.taxPercentage,
    taxLines: copyTaxLines(category.taxLines),
  };
}

/** The snapshot keys that carry a category's tax form lines, now and before #3016. */
const TAX_LINE_SNAPSHOT_KEYS = [
  "taxLines",
  "taxFormId",
  "taxFormLineId",
  "taxFormCopy",
] as const;

/**
 * The tax form lines a category snapshot carries, or null when it carries
 * none of the keys (a snapshot from before tax reporting, which leaves the
 * stored lines as they are). A snapshot recorded before a category could be
 * on several lines holds the one link as `taxFormId`, `taxFormLineId` and
 * `taxFormCopy`; it is read as a list of that link, or of none.
 */
export function taxLinesOfSnapshot(
  snapshot: Record<string, any> | null | undefined,
): CategoryTaxLineRef[] | null {
  if (!snapshot) return null;
  if (Array.isArray(snapshot.taxLines)) {
    return normalizeTaxLines(
      snapshot.taxLines
        .filter(
          (line: unknown): line is CategoryTaxLineInput =>
            typeof line === "object" &&
            line !== null &&
            typeof (line as CategoryTaxLineInput).taxFormId === "string",
        )
        .map((line: CategoryTaxLineInput) => ({
          ...line,
          // A snapshot from before issue #3021 has no required tags.
          requiredTagIds: Array.isArray(line.requiredTagIds)
            ? line.requiredTagIds.filter(
                (id): id is string => typeof id === "string",
              )
            : [],
          // A snapshot from before issue #3044 counts every payee.
          payeeMode: TAX_LINE_PAYEE_MODES.includes(
            line.payeeMode as TaxLinePayeeMode,
          )
            ? line.payeeMode
            : "any",
          payeeIds: Array.isArray(line.payeeIds)
            ? line.payeeIds.filter((id): id is string => typeof id === "string")
            : [],
        })),
    );
  }
  if (!("taxFormId" in snapshot)) return null;
  return typeof snapshot.taxFormId === "string" && snapshot.taxFormId !== ""
    ? normalizeTaxLines([
        {
          taxFormId: snapshot.taxFormId,
          taxFormLineId: snapshot.taxFormLineId ?? null,
          taxFormCopy: snapshot.taxFormCopy ?? null,
        },
      ])
    : [];
}

/**
 * A category snapshot without its tax form line keys: the lines are rows of
 * `category_tax_lines`, never columns of the category, and are written back
 * by `restoreCategoryTaxLines`.
 */
export function withoutTaxLineKeys(
  snapshot: Record<string, any>,
): Record<string, any> {
  const next = { ...snapshot };
  for (const key of TAX_LINE_SNAPSHOT_KEYS) delete next[key];
  return next;
}

/**
 * Write a category's tax form lines back from an undo (or redo) snapshot, in
 * its own transaction: a link whose form or line has been deleted since is
 * dropped rather than failing the whole undo on a foreign key (CT-2).
 */
export async function restoreCategoryTaxLines(
  manager: EntityManager,
  userId: string,
  categoryId: string,
  lines: readonly CategoryTaxLineRef[],
): Promise<void> {
  await replaceCategoryTaxLines(manager, userId, [
    { categoryId, lines: await liveTaxLines(manager, userId, lines) },
  ]);
}

/**
 * A snapshot replayed later may name a group deleted since, or an
 * abbreviation another category has taken since. Writing it back as it
 * stands would fail the whole undo on a foreign key or the unique index, so
 * each reference that no longer resolves is dropped. Snapshots from before
 * these columns existed carry none of the keys and pass through unchanged.
 * The tax form lines are filtered the same way when they are written back
 * (`restoreCategoryTaxLines`).
 */
export async function withLiveCategoryReferences(
  manager: EntityManager,
  userId: string,
  categoryId: string | null,
  snapshot: Record<string, any>,
): Promise<Record<string, any>> {
  const next = { ...snapshot };
  if (next.categoryGroupId) {
    const [group] = await manager.query(
      `SELECT 1 FROM category_groups WHERE id = $1 AND user_id = $2`,
      [next.categoryGroupId, userId],
    );
    if (!group) next.categoryGroupId = null;
  }
  if (next.abbreviation) {
    // Another category or a payee may hold it now (PAYEE-ABBR-1).
    const taken = await findAbbreviationHolder(
      manager,
      userId,
      [next.abbreviation],
      { categoryId: categoryId ?? undefined },
    );
    if (taken) next.abbreviation = null;
  }
  return next;
}

/**
 * The descendants an "Apply to subcategories" edit rewrote, with the tax
 * fields each held on this side of the edit, when the snapshot carries them.
 * Like a delete's `movedRows`, the list is not a column: the undo strips it
 * before replaying the category itself.
 */
export function descendantTaxOf(
  snapshot: Record<string, any> | null | undefined,
): DescendantTaxFields[] | null {
  const list = snapshot?.descendantTax;
  return Array.isArray(list) && list.length > 0 ? list : null;
}

/**
 * Lock the listed categories of `userId` in id order (the order every subtree
 * lock here takes, `clearUnfitBudgetMarks` included) and read each one's
 * current type; a category deleted since is absent from the map.
 */
async function lockCategoryTypes(
  manager: EntityManager,
  userId: string,
  ids: readonly string[],
): Promise<Map<string, CategoryType>> {
  const rows = returnedRows<{ id: string; category_type: CategoryType }>(
    await manager.query(
      `SELECT id, category_type FROM categories
        WHERE user_id = $1 AND id = ANY($2::uuid[])
        ORDER BY id
          FOR UPDATE`,
      [userId, ids],
    ),
  );
  return new Map(rows.map((row) => [row.id, row.category_type]));
}

/** The last entry per id, in first-seen order. */
function lastPerId<T extends { id: string }>(entries: readonly T[]): T[] {
  return [...new Map(entries.map((entry) => [entry.id, entry])).values()];
}

/**
 * Write each listed descendant's tax fields back, in the undo's (or redo's)
 * own transaction. A descendant deleted since is skipped; a tax form line
 * whose form or line has been deleted since is dropped, as
 * `restoreCategoryTaxLines` drops it (CT-2); a treatment the descendant's
 * current type no longer takes is cleared with its percentage, as a re-type
 * clears it (CT-1). A fixed number of statements whatever the list's length:
 * one lock, one read each of the live forms and lines, one write of the
 * columns and one replace of the lines.
 */
export async function restoreDescendantTax(
  manager: EntityManager,
  userId: string,
  entries: readonly DescendantTaxFields[],
): Promise<void> {
  const unique = lastPerId(entries);
  if (unique.length === 0) return;
  const types = await lockCategoryTypes(
    manager,
    userId,
    unique.map((entry) => entry.id),
  );
  const live = unique.filter((entry) => types.has(entry.id));
  if (live.length === 0) return;

  // An entry recorded before #3016 carries the one link as three fields.
  const linesOf = (entry: DescendantTaxFields) =>
    taxLinesOfSnapshot(entry as unknown as Record<string, any>) ?? [];
  const liveKeys = new Set(
    (
      await liveTaxLines(
        manager,
        userId,
        live.flatMap((entry) => linesOf(entry)),
      )
    ).map(taxLineKey),
  );

  const rows = live.map((entry) => {
    const treatment =
      entry.taxTreatment &&
      taxTreatmentFits(entry.taxTreatment, types.get(entry.id) as CategoryType)
        ? entry.taxTreatment
        : null;
    return {
      id: entry.id,
      include: entry.taxInclude === true,
      treatment,
      percentage: treatment === null ? null : (entry.taxPercentage ?? null),
      lines: distinctTaxLines(
        linesOf(entry).filter((line) => liveKeys.has(taxLineKey(line))),
      ),
    };
  });
  await manager.query(
    `UPDATE categories c
        SET tax_include = v.tax_include, tax_treatment = v.tax_treatment,
            tax_percentage = v.tax_percentage
       FROM unnest($2::uuid[], $3::boolean[], $4::text[], $5::numeric[])
            AS v(id, tax_include, tax_treatment, tax_percentage)
      WHERE c.id = v.id AND c.user_id = $1`,
    [
      userId,
      rows.map((row) => row.id),
      rows.map((row) => row.include),
      rows.map((row) => row.treatment),
      rows.map((row) => row.percentage),
    ],
  );
  await replaceCategoryTaxLines(
    manager,
    userId,
    rows.map((row) => ({ categoryId: row.id, lines: row.lines })),
  );
}

/**
 * A descendant's budget mark or tax treatment that a move or a type change
 * cleared because the new type did not take it (CT-1), as the edit's undo
 * entry keeps it: a treatment with the percentage cleared beside it, and a
 * tax form line's (`taxLineTreatment`, issue #3047) with the form, line and
 * copy that name the line.
 */
export interface ClearedDescendantValue {
  id: string;
  field: "budgetMark" | "taxTreatment" | "taxLineTreatment";
  previous: string;
  previousPercentage?: number | null;
  taxLine?: ClearedTaxLineKey;
}

/**
 * The descendants' values a move or type change cleared, when the snapshot
 * carries them. Only the edit's `beforeData` does: a redo re-types the
 * subtree and the clear runs again, so the redo side needs no list. Like
 * `descendantTax`, it is not a column and is stripped before the replay.
 */
export function clearedDescendantsOf(
  snapshot: Record<string, any> | null | undefined,
): ClearedDescendantValue[] | null {
  const list = snapshot?.clearedDescendants;
  return Array.isArray(list) && list.length > 0 ? list : null;
}

/**
 * Write back the marks and treatments a move or type change cleared from the
 * descendants, once the undo has restored the category's type (and the
 * trigger the subtree's). Each goes back only where the restored type takes
 * it (CT-1); a descendant deleted since is skipped. One lock, one write.
 */
export async function restoreClearedDescendants(
  manager: EntityManager,
  userId: string,
  entries: readonly ClearedDescendantValue[],
): Promise<void> {
  if (entries.length === 0) return;
  const types = await lockCategoryTypes(manager, userId, [
    ...new Set(entries.map((entry) => entry.id)),
  ]);
  const writes = new Map<
    string,
    {
      mark?: BudgetMark;
      treatment?: { value: TaxTreatment; percentage: number | null };
    }
  >();
  const lineWrites: {
    id: string;
    line: ClearedTaxLineKey;
    treatment: TaxTreatment;
    percentage: number | null;
  }[] = [];
  for (const entry of entries) {
    const type = types.get(entry.id);
    if (!type) continue;
    if (entry.field === "taxLineTreatment") {
      const treatment = entry.previous as TaxTreatment;
      if (entry.taxLine && taxTreatmentFits(treatment, type)) {
        lineWrites.push({
          id: entry.id,
          line: entry.taxLine,
          treatment,
          percentage: treatmentTakesPercentage(treatment)
            ? (entry.previousPercentage ?? null)
            : null,
        });
      }
      continue;
    }
    const write = writes.get(entry.id) ?? {};
    if (entry.field === "budgetMark") {
      const mark = entry.previous as BudgetMark;
      if (budgetMarkFits(mark, type)) write.mark = mark;
    } else {
      const treatment = entry.previous as TaxTreatment;
      if (taxTreatmentFits(treatment, type)) {
        write.treatment = {
          value: treatment,
          percentage: treatmentTakesPercentage(treatment)
            ? (entry.previousPercentage ?? null)
            : null,
        };
      }
    }
    writes.set(entry.id, write);
  }
  // A line's treatment goes back to the link still naming the same form,
  // line and copy, only where nothing has set one since.
  if (lineWrites.length > 0) {
    await manager.query(
      `UPDATE category_tax_lines l
          SET tax_treatment = v.tax_treatment, tax_percentage = v.tax_percentage
         FROM unnest($2::uuid[], $3::uuid[], $4::uuid[], $5::text[],
                     $6::text[], $7::numeric[])
              AS v(category_id, tax_form_id, tax_form_line_id, tax_form_copy,
                   tax_treatment, tax_percentage)
        WHERE l.user_id = $1 AND l.category_id = v.category_id
          AND l.tax_form_id = v.tax_form_id
          AND l.tax_form_line_id IS NOT DISTINCT FROM v.tax_form_line_id
          AND l.tax_form_copy IS NOT DISTINCT FROM v.tax_form_copy
          AND l.tax_treatment IS NULL`,
      [
        userId,
        lineWrites.map((write) => write.id),
        lineWrites.map((write) => write.line.taxFormId),
        lineWrites.map((write) => write.line.taxFormLineId),
        lineWrites.map((write) => write.line.taxFormCopy),
        lineWrites.map((write) => write.treatment),
        lineWrites.map((write) => write.percentage),
      ],
    );
  }
  const rows = [...writes.entries()].filter(
    ([, write]) => write.mark !== undefined || write.treatment !== undefined,
  );
  if (rows.length === 0) return;
  await manager.query(
    `UPDATE categories c
        SET budget_mark = CASE WHEN v.set_mark THEN v.budget_mark
                               ELSE c.budget_mark END,
            tax_treatment = CASE WHEN v.set_treatment THEN v.tax_treatment
                                 ELSE c.tax_treatment END,
            tax_percentage = CASE WHEN v.set_treatment THEN v.tax_percentage
                                  ELSE c.tax_percentage END
       FROM unnest($2::uuid[], $3::boolean[], $4::text[], $5::boolean[],
                   $6::text[], $7::numeric[])
            AS v(id, set_mark, budget_mark, set_treatment, tax_treatment,
                 tax_percentage)
      WHERE c.id = v.id AND c.user_id = $1`,
    [
      userId,
      rows.map(([id]) => id),
      rows.map(([, write]) => write.mark !== undefined),
      rows.map(([, write]) => write.mark ?? null),
      rows.map(([, write]) => write.treatment !== undefined),
      rows.map(([, write]) => write.treatment?.value ?? null),
      rows.map(([, write]) => write.treatment?.percentage ?? null),
    ],
  );
}
