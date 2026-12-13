import { BadRequestException } from "@nestjs/common";
import { EntityManager, In } from "typeorm";
import { tr } from "../i18n/translate";
import { returnedRows } from "../common/db/query-result";
import {
  taxFormLineNotFound,
  taxFormNotFound,
} from "../tax-forms/tax-form-errors";
import { CategoryTaxLine } from "./entities/category-tax-line.entity";
import {
  CategoryTaxLineRef,
  distinctTaxLines,
  firstDuplicateTaxLine,
} from "./category-tax-line.types";

/**
 * The one door to `category_tax_lines`, the tax form lines a category is
 * reported on (docs/specs/category-tax-groups.md section 5, issue #3016).
 * Every function takes the caller's manager, so a check runs inside the
 * transaction that writes, before the write.
 */

/**
 * Each category's links, in their order. `categoryIds` limits the read; when
 * absent every link of `userId` is read. A category with none is absent from
 * the map.
 */
export async function loadCategoryTaxLines(
  m: EntityManager,
  userId: string,
  categoryIds?: readonly string[],
): Promise<Map<string, CategoryTaxLineRef[]>> {
  if (categoryIds && categoryIds.length === 0) return new Map();
  const rows = await m.getRepository(CategoryTaxLine).find({
    where: categoryIds
      ? { userId, categoryId: In([...categoryIds]) }
      : { userId },
    order: { categoryId: "ASC", position: "ASC", createdAt: "ASC", id: "ASC" },
  });
  const byCategory = new Map<string, CategoryTaxLineRef[]>();
  for (const row of rows) {
    const list = byCategory.get(row.categoryId) ?? [];
    list.push({
      taxFormId: row.taxFormId,
      taxFormLineId: row.taxFormLineId,
      taxFormCopy: row.taxFormCopy,
    });
    byCategory.set(row.categoryId, list);
  }
  return byCategory;
}

/** Each category with its `taxLines` (an empty list for one with none). */
export async function withTaxLines<T extends { id: string }>(
  m: EntityManager,
  userId: string,
  categories: readonly T[],
): Promise<(T & { taxLines: CategoryTaxLineRef[] })[]> {
  const byCategory = await loadCategoryTaxLines(
    m,
    userId,
    categories.map((c) => c.id),
  );
  return categories.map((category) => ({
    ...category,
    taxLines: byCategory.get(category.id) ?? [],
  }));
}

/**
 * Refuse, before any write, a list of links the rules forbid: one link named
 * twice (the unique link constraint would refuse it later, as a 500), a form
 * that is not `userId`'s (404), a line that is not theirs (404), or a line of
 * another form than the one named beside it (400, CT-2). Two statements
 * whatever the list's length.
 */
export async function assertTaxLinesValid(
  m: EntityManager,
  userId: string,
  lines: readonly CategoryTaxLineRef[],
): Promise<void> {
  if (lines.length === 0) return;
  if (firstDuplicateTaxLine(lines)) {
    throw new BadRequestException(
      tr(
        "errors.categories.taxLineDuplicate",
        "The same tax form line and copy is listed twice",
      ),
    );
  }
  const formIds = [...new Set(lines.map((line) => line.taxFormId))];
  const ownedForms = new Set(
    returnedRows<{ id: string }>(
      await m.query(
        `SELECT id FROM tax_forms WHERE user_id = $1 AND id = ANY($2::uuid[])`,
        [userId, formIds],
      ),
    ).map((row) => row.id),
  );
  const missingForm = formIds.find((id) => !ownedForms.has(id));
  if (missingForm) throw taxFormNotFound(missingForm);

  const lineIds = [
    ...new Set(
      lines
        .map((line) => line.taxFormLineId)
        .filter((id): id is string => id !== null),
    ),
  ];
  if (lineIds.length === 0) return;
  const formOfLine = new Map(
    returnedRows<{ id: string; tax_form_id: string }>(
      await m.query(
        `SELECT id, tax_form_id FROM tax_form_lines
          WHERE user_id = $1 AND id = ANY($2::uuid[])`,
        [userId, lineIds],
      ),
    ).map((row) => [row.id, row.tax_form_id]),
  );
  for (const line of lines) {
    if (line.taxFormLineId === null) continue;
    const formId = formOfLine.get(line.taxFormLineId);
    if (formId === undefined) throw taxFormLineNotFound(line.taxFormLineId);
    if (formId !== line.taxFormId) {
      throw new BadRequestException(
        tr(
          "errors.categories.taxFormLineMismatch",
          `Tax form line ${line.taxFormLineId} does not belong to the category's tax form`,
          { id: line.taxFormLineId },
        ),
      );
    }
  }
}

/**
 * `lines` without the links whose form or line has been deleted since they
 * were recorded (an undo or a redo replaying an old snapshot), and without a
 * repeat of a link: what can still be written. Never refuses.
 */
export async function liveTaxLines(
  m: EntityManager,
  userId: string,
  lines: readonly CategoryTaxLineRef[],
): Promise<CategoryTaxLineRef[]> {
  if (lines.length === 0) return [];
  const formIds = [...new Set(lines.map((line) => line.taxFormId))];
  const liveForms = new Set(
    returnedRows<{ id: string }>(
      await m.query(
        `SELECT id FROM tax_forms WHERE user_id = $1 AND id = ANY($2::uuid[])`,
        [userId, formIds],
      ),
    ).map((row) => row.id),
  );
  const lineIds = [
    ...new Set(
      lines
        .map((line) => line.taxFormLineId)
        .filter((id): id is string => id !== null),
    ),
  ];
  const formOfLine = new Map(
    lineIds.length === 0
      ? []
      : returnedRows<{ id: string; tax_form_id: string }>(
          await m.query(
            `SELECT id, tax_form_id FROM tax_form_lines
              WHERE user_id = $1 AND id = ANY($2::uuid[])`,
            [userId, lineIds],
          ),
        ).map((row) => [row.id, row.tax_form_id]),
  );
  return distinctTaxLines(
    lines.filter(
      (line) =>
        liveForms.has(line.taxFormId) &&
        (line.taxFormLineId === null ||
          formOfLine.get(line.taxFormLineId) === line.taxFormId),
    ),
  );
}

/** One category's links as a write replaces them. */
export interface CategoryTaxLinesWrite {
  categoryId: string;
  lines: readonly CategoryTaxLineRef[];
}

/**
 * Replace the links of each listed category with its list, in that order.
 * The categories are locked first, in id order (the order every subtree lock
 * takes), so two writes of one category's links run one after the other and
 * the later one's DELETE sees the earlier one's rows: a replace never merges
 * with a concurrent one. A category of another owner, or one deleted since,
 * is skipped. The lists are written as given: the caller has validated them
 * (`assertTaxLinesValid`) or filtered them (`liveTaxLines`). A fixed number
 * of statements whatever the number of categories.
 */
export async function replaceCategoryTaxLines(
  m: EntityManager,
  userId: string,
  writes: readonly CategoryTaxLinesWrite[],
): Promise<void> {
  if (writes.length === 0) return;
  const byCategory = new Map(
    writes.map((write) => [write.categoryId, write.lines]),
  );
  const locked = returnedRows<{ id: string }>(
    await m.query(
      `SELECT id FROM categories
        WHERE user_id = $1 AND id = ANY($2::uuid[])
        ORDER BY id
          FOR UPDATE`,
      [userId, [...byCategory.keys()]],
    ),
  ).map((row) => row.id);
  if (locked.length === 0) return;
  await m.query(
    `DELETE FROM category_tax_lines
      WHERE user_id = $1 AND category_id = ANY($2::uuid[])`,
    [userId, locked],
  );
  const categoryIds: string[] = [];
  const formIds: string[] = [];
  const lineIds: (string | null)[] = [];
  const copies: (string | null)[] = [];
  const positions: number[] = [];
  for (const categoryId of locked) {
    for (const [position, line] of (
      byCategory.get(categoryId) ?? []
    ).entries()) {
      categoryIds.push(categoryId);
      formIds.push(line.taxFormId);
      lineIds.push(line.taxFormLineId);
      copies.push(line.taxFormCopy);
      positions.push(position);
    }
  }
  await mirrorFirstLink(m, userId, locked, byCategory);
  if (categoryIds.length === 0) return;
  await m.query(
    `INSERT INTO category_tax_lines
            (user_id, category_id, tax_form_id, tax_form_line_id,
             tax_form_copy, position)
     SELECT $1, v.category_id, v.tax_form_id, v.tax_form_line_id,
            v.tax_form_copy, v.position
       FROM unnest($2::uuid[], $3::uuid[], $4::uuid[], $5::text[],
                   $6::smallint[])
            AS v(category_id, tax_form_id, tax_form_line_id, tax_form_copy,
                 position)`,
    [userId, categoryIds, formIds, lineIds, copies, positions],
  );
}

/**
 * Copy each category's first link into the superseded `tax_form_id`,
 * `tax_form_line_id` and `tax_form_copy` columns (none for a category with
 * no link), so the previous release, which reads only those, still shows a
 * category's first line while a rolling deployment runs both releases or
 * after a rollback. Nothing in this release reads them; the later release
 * that drops the columns drops this write with them. One statement, and a
 * row already holding the values is not rewritten.
 */
async function mirrorFirstLink(
  m: EntityManager,
  userId: string,
  categoryIds: readonly string[],
  byCategory: ReadonlyMap<string, readonly CategoryTaxLineRef[]>,
): Promise<void> {
  const first = categoryIds.map((id) => byCategory.get(id)?.[0] ?? null);
  await m.query(
    `UPDATE categories c
        SET tax_form_id = v.tax_form_id,
            tax_form_line_id = v.tax_form_line_id,
            tax_form_copy = v.tax_form_copy
       FROM unnest($2::uuid[], $3::uuid[], $4::uuid[], $5::text[])
            AS v(id, tax_form_id, tax_form_line_id, tax_form_copy)
      WHERE c.id = v.id AND c.user_id = $1
        AND (c.tax_form_id, c.tax_form_line_id, c.tax_form_copy)
            IS DISTINCT FROM (v.tax_form_id, v.tax_form_line_id, v.tax_form_copy)`,
    [
      userId,
      [...categoryIds],
      first.map((link) => link?.taxFormId ?? null),
      first.map((link) => link?.taxFormLineId ?? null),
      first.map((link) => link?.taxFormCopy ?? null),
    ],
  );
}
