import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { tr } from "../i18n/translate";
import { sanitizeHtmlString } from "../common/decorators/sanitize-html.decorator";
import type { CategoryTaxLinePreview } from "../ai/actions/ai-action.types";
import { TaxForm } from "../tax-forms/entities/tax-form.entity";
import { TaxFormLine } from "../tax-forms/entities/tax-form-line.entity";
import {
  resolveTaxFormByName,
  resolveTaxFormLine,
  taxFormLinesOf,
} from "../tax-forms/tax-form-name-resolution";
import { taxLineLabel } from "../tax-forms/tax-form-tool.types";
import { Category } from "./entities/category.entity";
import { CategoryType } from "./category-type.util";
import {
  CategoryTaxFields,
  normalizeOptionalText,
  resolveCategoryTaxFields,
  withoutUnfitTreatment,
} from "./category-classification";
import {
  CategoryTaxLineInput,
  CategoryTaxLineRef,
  MAX_CATEGORY_TAX_LINES,
  copyTaxLines,
  sameTaxLines,
  taxLineKey,
} from "./category-tax-line.types";
import { loadCategoryTaxLines } from "./category-tax-lines";
import type {
  ManageCategoryRow,
  ManageCategoryTaxLineInput,
  UpdateCategoryPreview,
} from "./category-tool.types";

/**
 * The tax half of `manage_categories`' previews (`CategoryToolPrepService`):
 * the tax form lines a model names, added to and removed from the stored
 * list, and the tax fields an edit leaves, worked out by the write's own
 * `resolveCategoryTaxFields`.
 */

/** Text as the REST DTOs store it: angle brackets stripped, trimmed. */
export function clean(raw: string): string {
  return sanitizeHtmlString(raw).trim();
}

/**
 * As the DTOs store optional text: markup stripped, trimmed, and an empty
 * string is null (a clear); undefined is "not given".
 */
export function cleanOptional(
  raw: string | undefined,
): string | null | undefined {
  return raw === undefined
    ? undefined
    : normalizeOptionalText(sanitizeHtmlString(raw));
}

/** A tax form line resolved from a model's names. */
export interface ResolvedTaxLine {
  ref: CategoryTaxLineRef;
  view: CategoryTaxLinePreview;
  /**
   * The model gave the line no treatment: the write starts it with the
   * category's own (issue #3047), so `ref`'s null treatment is a placeholder.
   */
  inheritsTreatment: boolean;
}

/**
 * `lines` as a write request carries them: an added line the model gave no
 * treatment is sent without one, so `resolveCategoryTaxFields` starts it
 * with the category's treatment as the write leaves it (issue #3047).
 */
export function requestTaxLines(
  lines: readonly CategoryTaxLineRef[],
  added: readonly ResolvedTaxLine[],
): CategoryTaxLineInput[] {
  const inheriting = new Set(
    added
      .filter((line) => line.inheritsTreatment)
      .map((line) => taxLineKey(line.ref)),
  );
  return lines.map((line) =>
    inheriting.has(taxLineKey(line))
      ? { ...line, taxTreatment: undefined, taxPercentage: undefined }
      : line,
  );
}

/**
 * The tax fields after the edit, worked out by the write's own
 * `resolveCategoryTaxFields` from the stored ones, with the tax form lines
 * added and removed. Only what changes is set on the preview; an edit of
 * the lines signs the list it read.
 */
export async function applyTaxEdit(
  m: EntityManager,
  userId: string,
  preview: UpdateCategoryPreview,
  category: Category,
  row: ManageCategoryRow,
  finalType: CategoryType,
  context: { retypedOrMoved: boolean; name: string },
): Promise<void> {
  const stored =
    (await loadCategoryTaxLines(m, userId, [category.id])).get(category.id) ??
    [];
  const current: CategoryTaxFields = {
    taxInclude: category.taxInclude,
    taxTreatment: category.taxTreatment,
    taxPercentage: category.taxPercentage,
    taxLines: copyTaxLines(stored),
  };
  const editsLines =
    row.addTaxLines !== undefined || row.removeTaxLines !== undefined;
  let lines = copyTaxLines(stored);
  const removed: CategoryTaxLinePreview[] = [];
  let added: ResolvedTaxLine[] = [];
  if (editsLines) {
    const names = await taxFormNames(m, userId);
    for (const input of row.removeTaxLines ?? []) {
      const match = await matchTaxLines(m, userId, input);
      const kept = lines.filter((line) => !match(line));
      if (kept.length === lines.length) {
        throw new BadRequestException(
          tr(
            "errors.categories.taxLineNotOnCategory",
            `"${context.name}" is not reported on ${describeInput(input)}.`,
            { name: context.name, line: describeInput(input) },
          ),
        );
      }
      removed.push(...lines.filter(match).map((line) => viewOf(line, names)));
      lines = kept;
    }
    added = await resolveTaxLines(m, userId, row.addTaxLines ?? []);
    lines = appendTaxLines(lines, added, context.name);
  }
  const resolved = await resolveCategoryTaxFields(
    m,
    userId,
    current,
    {
      taxInclude: row.taxInclude,
      taxTreatment: row.taxTreatment === "" ? null : row.taxTreatment,
      taxPercentage: row.taxPercentage,
      ...(editsLines ? { taxLines: requestTaxLines(lines, added) } : {}),
    },
    finalType,
    { retypedOrMoved: context.retypedOrMoved },
  );
  // A stored treatment a move or a type change leaves unfit is cleared by
  // the write, with its percentage (`clearUnfitTaxTreatments`).
  const next = withoutUnfitTreatment(resolved, finalType);
  if (next.taxInclude !== current.taxInclude) {
    preview.taxInclude = next.taxInclude;
  }
  if (next.taxTreatment !== current.taxTreatment) {
    preview.taxTreatment = next.taxTreatment;
  }
  if (next.taxPercentage !== current.taxPercentage) {
    preview.taxPercentage = next.taxPercentage;
  }
  if (!sameTaxLines(next.taxLines, current.taxLines)) {
    const names = await taxFormNames(m, userId);
    preview.taxLines = copyTaxLines(next.taxLines);
    preview.expectedTaxLines = copyTaxLines(current.taxLines);
    preview.taxLineNames = next.taxLines.map((line) => viewOf(line, names));
    if (added.length > 0) preview.addedTaxLines = added.map((l) => l.view);
    if (removed.length > 0) preview.removedTaxLines = removed;
  }
}

/** Each line a model named, resolved to the user's form and line. */
export async function resolveTaxLines(
  m: EntityManager,
  userId: string,
  inputs: readonly ManageCategoryTaxLineInput[],
): Promise<ResolvedTaxLine[]> {
  const resolved: ResolvedTaxLine[] = [];
  for (const input of inputs) {
    const form = await resolveTaxFormByName(m, userId, input.form);
    const line =
      input.line !== undefined && clean(input.line) !== ""
        ? resolveTaxFormLine(form, await taxFormLinesOf(m, form), input.line)
        : null;
    const copy = cleanOptional(input.copy) ?? null;
    resolved.push({
      ref: {
        taxFormId: form.id,
        taxFormLineId: line?.id ?? null,
        taxFormCopy: copy,
        // A line manage_categories adds requires no tag; required tags are
        // manage_category_tax_lines' (issue #3021).
        requiredTagIds: [],
        taxTreatment: input.taxTreatment ?? null,
        taxPercentage:
          input.taxTreatment === undefined
            ? null
            : (input.taxPercentage ?? null),
        payeeMode: "any",
        payeeIds: [],
      },
      inheritsTreatment: input.taxTreatment === undefined,
      view: {
        form: form.name,
        line: line ? taxLineLabel(line.lineNumber, line.name) : null,
        copy,
        ...(input.taxTreatment === undefined
          ? {}
          : {
              treatment: input.taxTreatment,
              percentage: input.taxPercentage ?? null,
            }),
      },
    });
  }
  return resolved;
}

/**
 * Which stored links a remove entry names: its form, and its line and copy
 * when given (a form alone names every link to the form).
 */
export async function matchTaxLines(
  m: EntityManager,
  userId: string,
  input: ManageCategoryTaxLineInput,
): Promise<(line: CategoryTaxLineRef) => boolean> {
  const form = await resolveTaxFormByName(m, userId, input.form);
  const line =
    input.line !== undefined && clean(input.line) !== ""
      ? resolveTaxFormLine(form, await taxFormLinesOf(m, form), input.line)
      : null;
  const copy = cleanOptional(input.copy);
  return (stored) =>
    stored.taxFormId === form.id &&
    (line === null || stored.taxFormLineId === line.id) &&
    (copy === undefined || stored.taxFormCopy === copy);
}

/** `lines` with `added` after them, refusing a link already there and too many. */
export function appendTaxLines(
  lines: readonly CategoryTaxLineRef[],
  added: readonly ResolvedTaxLine[],
  name: string,
): CategoryTaxLineRef[] {
  const next = copyTaxLines(lines);
  const keys = new Set(next.map(taxLineKey));
  for (const { ref, view } of added) {
    const key = taxLineKey(ref);
    if (keys.has(key)) {
      const line = describeView(view);
      throw new BadRequestException(
        tr(
          "errors.categories.taxLineAlreadyOnCategory",
          `"${name}" is already reported on ${line}.`,
          { name, line },
        ),
      );
    }
    keys.add(key);
    next.push({ ...ref });
  }
  if (next.length > MAX_CATEGORY_TAX_LINES) {
    throw new BadRequestException(
      tr(
        "errors.categories.tooManyTaxLines",
        `A category is reported on at most ${MAX_CATEGORY_TAX_LINES} tax form lines.`,
        { max: MAX_CATEGORY_TAX_LINES },
      ),
    );
  }
  return next;
}

/** The user's form names and line labels by id, for the card. */
export async function taxFormNames(
  m: EntityManager,
  userId: string,
): Promise<{ forms: Map<string, string>; lines: Map<string, string> }> {
  const forms = await m.getRepository(TaxForm).find({ where: { userId } });
  const lines = await m.getRepository(TaxFormLine).find({ where: { userId } });
  return {
    forms: new Map(forms.map((f) => [f.id, f.name])),
    lines: new Map(
      lines.map((l) => [l.id, taxLineLabel(l.lineNumber, l.name)]),
    ),
  };
}

export function viewOf(
  line: CategoryTaxLineRef,
  names: { forms: Map<string, string>; lines: Map<string, string> },
): CategoryTaxLinePreview {
  return {
    form: names.forms.get(line.taxFormId) ?? "",
    line: line.taxFormLineId
      ? (names.lines.get(line.taxFormLineId) ?? null)
      : null,
    copy: line.taxFormCopy,
    ...(line.taxTreatment
      ? { treatment: line.taxTreatment, percentage: line.taxPercentage }
      : {}),
  };
}

/** A line as an error message names it, in the words the model used. */
export function describeInput(input: ManageCategoryTaxLineInput): string {
  return describeView({
    form: clean(input.form),
    line: input.line ? clean(input.line) : null,
    copy: input.copy ? clean(input.copy) : null,
  });
}

export function describeView(view: CategoryTaxLinePreview): string {
  const where = view.line ? `${view.form} ${view.line}` : view.form;
  return view.copy ? `${where} (${view.copy})` : where;
}
