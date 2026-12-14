import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { tr } from "../i18n/translate";
import { withScopedDb } from "../common/db/scoped-db";
import { sanitizeHtmlString } from "../common/decorators/sanitize-html.decorator";
import { didYouMean } from "../common/name-suggestions.util";
import { Category } from "../categories/entities/category.entity";
import { Tag } from "../tags/entities/tag.entity";
import { loadCategoryTaxLines } from "../categories/category-tax-lines";
import {
  CategoryTaxLineRef,
  MAX_CATEGORY_TAX_LINES,
  MAX_CATEGORY_TAX_LINE_TAGS,
  copyTaxLines,
  normalizeTagIds,
  taxLineKey,
} from "../categories/category-tax-line.types";
import {
  qualifiedCategoryName,
  resolveCategoryNamePaths,
} from "../categories/category-name.util";
import {
  type TaxTreatment,
  treatmentTakesPercentage,
} from "../categories/category-tax.types";
import { assertLinkTreatmentValid } from "../categories/category-classification";
import { categoryTypeOf } from "../categories/category-type.util";
import { TaxForm } from "./entities/tax-form.entity";
import { TaxFormLine } from "./entities/tax-form-line.entity";
import {
  resolveTaxFormByName,
  resolveTaxFormLine,
  taxFormLinesOf,
} from "./tax-form-name-resolution";
import { taxLineLabel } from "./tax-form-tool.types";

/** The most characters a link's copy holds (`CategoryTaxLineDto.taxFormCopy`). */
const TAX_FORM_COPY_MAX = 50;

export type ManageCategoryTaxLineOperation = "add" | "update" | "remove";

/**
 * One `manage_category_tax_lines` write (issue #3021). `form`, `line` and
 * `copy` name the link: the one to add, or the one to edit or remove.
 */
export interface ManageCategoryTaxLineInput {
  /** The category, by name or "Parent: Child". */
  category: string;
  form: string;
  /** A line of `form`: its name, number or "number name". Absent: the form alone. */
  line?: string;
  /** Which copy of the form; absent or empty is none. */
  copy?: string;
  /** update: the link's new copy; an empty string clears it. */
  newCopy?: string;
  /** add or update: the tag names the link requires; an empty list clears them, absent keeps them. */
  requiredTags?: string[];
  /**
   * add or update: how the category is treated on the line (issue #3047). An
   * empty string follows the category's own treatment; absent keeps the
   * line's, or starts an added line with the category's.
   */
  taxTreatment?: TaxTreatment | "";
  /** add or update: the share claimable on the line; null clears it, absent keeps it. */
  taxPercentage?: number | null;
}

/** What a card shows about the link it changes (names, never ids). */
export interface CategoryTaxLinesDisplay {
  taxFormName: string;
  taxLineLabel: string | null;
  taxFormCopy: string | null;
  previousTaxFormCopy?: string | null;
  requiredTagNames: string[];
  previousRequiredTagNames?: string[];
  /** The treatment the line carries after the write; null follows the category's. */
  lineTaxTreatment: TaxTreatment | null;
  lineTaxPercentage: number | null;
  previousLineTaxTreatment?: TaxTreatment | null;
  previousLineTaxPercentage?: number | null;
}

/** A prepared `manage_category_tax_lines` write: the list it reads and the list it leaves. */
export interface CategoryTaxLinesPreview {
  categoryId: string;
  /** The category's qualified name ("Parent: Child"). */
  categoryName: string;
  op: ManageCategoryTaxLineOperation;
  expectedTaxLines: CategoryTaxLineRef[];
  taxLines: CategoryTaxLineRef[];
  display: CategoryTaxLinesDisplay;
}

/** One of a category's tax form lines as `list` answers it. */
export interface LlmCategoryTaxLine {
  form: string | null;
  /** "number name", or null for the form alone. */
  line: string | null;
  copy: string | null;
  /** The tags the line requires; empty counts every transaction. */
  requiredTags: string[];
  /** How the category is treated on the line; null follows the category's treatment. */
  treatment: TaxTreatment | null;
  /** The share claimable on the line, when its treatment takes one. */
  percentage: number | null;
}

export interface LlmCategoryTaxLines {
  category: string;
  taxInclude: boolean;
  treatment: TaxTreatment | null;
  lines: LlmCategoryTaxLine[];
}

/** Trimmed, markup stripped, as the REST DTO stores a copy; empty is none. */
function cleanCopy(raw: string | undefined): string | null {
  const copy = sanitizeHtmlString(raw ?? "").trim();
  if (copy.length > TAX_FORM_COPY_MAX) {
    throw new BadRequestException(
      tr(
        "errors.categories.taxFormCopyTooLong",
        `A tax form copy is at most ${TAX_FORM_COPY_MAX} characters.`,
        { max: TAX_FORM_COPY_MAX },
      ),
    );
  }
  return copy === "" ? null : copy;
}

/** Reference names a card and `list` show in place of ids. */
interface Names {
  forms: Map<string, string>;
  lines: Map<string, string>;
  tags: Map<string, string>;
}

/**
 * `manage_category_tax_lines`' one door for the assistant and the MCP server
 * (issue #3021): reads a category's tax form lines by name, and prepares a
 * write that adds one, edits its copy or the tags it requires, or removes
 * it, as the whole list the category is left with. Nothing is written here;
 * the card's confirm writes through `CategoriesService.update`, which refuses
 * when the category's lines are no longer the ones the card read.
 */
@Injectable()
export class CategoryTaxLineToolPrepService {
  constructor(private readonly dataSource: DataSource) {}

  /** A category's tax settings and its tax form lines, by name. */
  async list(userId: string, category: string): Promise<LlmCategoryTaxLines> {
    return withScopedDb(this.dataSource, async (m) => {
      const found = await this.resolveCategory(m, userId, category);
      const links =
        (await loadCategoryTaxLines(m, userId, [found.row.id])).get(
          found.row.id,
        ) ?? [];
      const names = await this.loadNames(m, userId);
      return {
        category: found.name,
        taxInclude: found.row.taxInclude,
        treatment: found.row.taxTreatment,
        lines: links.map((link) => ({
          form: names.forms.get(link.taxFormId) ?? null,
          line: link.taxFormLineId
            ? (names.lines.get(link.taxFormLineId) ?? null)
            : null,
          copy: link.taxFormCopy,
          requiredTags: this.tagNames(names, link.requiredTagIds),
          treatment: link.taxTreatment,
          percentage: link.taxPercentage,
        })),
      };
    });
  }

  /**
   * The list `op` leaves the category with, refusing what cannot be written:
   * an unknown category, form, line or tag (naming the closest), a link
   * added twice or edited or removed when the category is not on it, a 21st
   * link, an edit that changes nothing.
   */
  async prepare(
    userId: string,
    op: ManageCategoryTaxLineOperation,
    input: ManageCategoryTaxLineInput,
  ): Promise<CategoryTaxLinesPreview> {
    return withScopedDb(this.dataSource, async (m) => {
      const found = await this.resolveCategory(m, userId, input.category);
      const current =
        (await loadCategoryTaxLines(m, userId, [found.row.id])).get(
          found.row.id,
        ) ?? [];
      const form = await resolveTaxFormByName(m, userId, input.form);
      const line = input.line
        ? resolveTaxFormLine(form, await taxFormLinesOf(m, form), input.line)
        : null;
      const copy = cleanCopy(input.copy);
      const key = taxLineKey({
        taxFormId: form.id,
        taxFormLineId: line?.id ?? null,
        taxFormCopy: copy,
      });
      const index = current.findIndex((link) => taxLineKey(link) === key);
      const label = line ? taxLineLabel(line.lineNumber, line.name) : null;
      const what =
        (label ? `${form.name} ${label}` : form.name) +
        (copy ? ` (copy ${copy})` : "");
      const names = await this.loadNames(m, userId);
      const tagIds =
        input.requiredTags === undefined
          ? undefined
          : this.resolveTags(names, input.requiredTags);

      const base = {
        categoryId: found.row.id,
        categoryName: found.name,
        op,
        expectedTaxLines: copyTaxLines(current),
      };
      if (op === "add") {
        if (index >= 0) {
          throw new BadRequestException(
            tr(
              "errors.categories.taxLineAlreadyOnCategory",
              `"${found.name}" is already reported on ${what}.`,
              { name: found.name, line: what },
            ),
          );
        }
        if (current.length >= MAX_CATEGORY_TAX_LINES) {
          throw new BadRequestException(
            tr(
              "errors.categories.tooManyTaxLines",
              `A category is reported on at most ${MAX_CATEGORY_TAX_LINES} tax form lines.`,
              { max: MAX_CATEGORY_TAX_LINES },
            ),
          );
        }
        const treatment = this.lineTreatment(found.row, input, {
          taxTreatment: found.row.taxTreatment,
          taxPercentage: found.row.taxPercentage,
        });
        const added: CategoryTaxLineRef = {
          taxFormId: form.id,
          taxFormLineId: line?.id ?? null,
          taxFormCopy: copy,
          requiredTagIds: tagIds ?? [],
          ...treatment,
        };
        return {
          ...base,
          taxLines: [...copyTaxLines(current), added],
          display: {
            taxFormName: form.name,
            taxLineLabel: label,
            taxFormCopy: copy,
            requiredTagNames: this.tagNames(names, added.requiredTagIds),
            lineTaxTreatment: added.taxTreatment,
            lineTaxPercentage: added.taxPercentage,
          },
        };
      }

      if (index < 0) {
        throw new NotFoundException(
          tr(
            "errors.categories.taxLineNotOnCategory",
            `"${found.name}" is not reported on ${what}.`,
            { name: found.name, line: what },
          ),
        );
      }
      const link = current[index];
      if (op === "remove") {
        return {
          ...base,
          taxLines: copyTaxLines(current).filter((_l, i) => i !== index),
          display: {
            taxFormName: form.name,
            taxLineLabel: label,
            taxFormCopy: copy,
            requiredTagNames: this.tagNames(names, link.requiredTagIds),
            lineTaxTreatment: link.taxTreatment,
            lineTaxPercentage: link.taxPercentage,
          },
        };
      }

      const nextCopy =
        input.newCopy === undefined ? copy : cleanCopy(input.newCopy);
      const nextTags = tagIds ?? link.requiredTagIds;
      const treatment = this.lineTreatment(found.row, input, link);
      const edited: CategoryTaxLineRef = {
        ...link,
        taxFormCopy: nextCopy,
        requiredTagIds: nextTags,
        ...treatment,
      };
      const copyChanged = nextCopy !== copy;
      const tagsChanged = nextTags.join(",") !== link.requiredTagIds.join(",");
      const treatmentChanged =
        treatment.taxTreatment !== link.taxTreatment ||
        treatment.taxPercentage !== link.taxPercentage;
      if (!copyChanged && !tagsChanged && !treatmentChanged) {
        throw new BadRequestException(
          tr(
            "errors.categories.taxLineNoChange",
            `${found.name} on ${what} already has these values: give a newCopy or requiredTags/taxTreatment/taxPercentage that differ.`,
            { category: found.name, line: what },
          ),
        );
      }
      if (
        copyChanged &&
        current.some(
          (other, i) => i !== index && taxLineKey(other) === taxLineKey(edited),
        )
      ) {
        // Named by the copy it would take, the one already in use.
        const taken =
          (label ? `${form.name} ${label}` : form.name) +
          (nextCopy ? ` (copy ${nextCopy})` : "");
        throw new BadRequestException(
          tr(
            "errors.categories.taxLineAlreadyOnCategory",
            `"${found.name}" is already reported on ${taken}.`,
            { name: found.name, line: taken },
          ),
        );
      }
      return {
        ...base,
        taxLines: copyTaxLines(current).map((l, i) =>
          i === index ? edited : l,
        ),
        display: {
          taxFormName: form.name,
          taxLineLabel: label,
          taxFormCopy: nextCopy,
          ...(copyChanged ? { previousTaxFormCopy: copy } : {}),
          requiredTagNames: this.tagNames(names, nextTags),
          ...(tagsChanged
            ? {
                previousRequiredTagNames: this.tagNames(
                  names,
                  link.requiredTagIds,
                ),
              }
            : {}),
          lineTaxTreatment: edited.taxTreatment,
          lineTaxPercentage: edited.taxPercentage,
          ...(treatmentChanged
            ? {
                previousLineTaxTreatment: link.taxTreatment,
                previousLineTaxPercentage: link.taxPercentage,
              }
            : {}),
        },
      };
    });
  }

  /**
   * The treatment and percentage a line takes from `input` (issue #3047),
   * from `held` for what the input leaves out: an empty treatment follows
   * the category's own, a percentage kept from `held` is dropped beside a
   * treatment that takes none, and a treatment the category's type does not
   * take, or a percentage sent beside one that takes none, is refused before
   * any card is shown (CT-1, CT-3).
   */
  private lineTreatment(
    category: Category,
    input: ManageCategoryTaxLineInput,
    held: Pick<CategoryTaxLineRef, "taxTreatment" | "taxPercentage">,
  ): Pick<CategoryTaxLineRef, "taxTreatment" | "taxPercentage"> {
    // A percentage alone on a line that follows its category claims under
    // the category's treatment, which the line now holds as its own.
    const follows =
      input.taxTreatment === undefined &&
      held.taxTreatment === null &&
      input.taxPercentage !== undefined &&
      input.taxPercentage !== null;
    const taxTreatment =
      input.taxTreatment === undefined
        ? follows
          ? category.taxTreatment
          : held.taxTreatment
        : input.taxTreatment === ""
          ? null
          : input.taxTreatment;
    let taxPercentage =
      input.taxPercentage === undefined
        ? held.taxPercentage
        : input.taxPercentage;
    if (
      input.taxPercentage === undefined &&
      !treatmentTakesPercentage(taxTreatment)
    ) {
      taxPercentage = null;
    }
    assertLinkTreatmentValid(
      taxTreatment,
      taxPercentage,
      categoryTypeOf(category),
    );
    return { taxTreatment, taxPercentage };
  }

  /**
   * The user's category a tool names (bare, "Parent: Child" or its
   * abbreviation), with its qualified name; an unknown name is refused naming
   * the closest, and one naming several categories lists them, never guessed.
   */
  private async resolveCategory(
    m: EntityManager,
    userId: string,
    raw: string,
  ): Promise<{ row: Category; name: string }> {
    const categories = await m
      .getRepository(Category)
      .find({ where: { userId } });
    const byId = new Map(categories.map((c) => [c.id, c]));
    const qualified = (c: Category) =>
      qualifiedCategoryName(
        c.name,
        c.parentId ? (byId.get(c.parentId)?.name ?? null) : null,
      );
    const [match] = resolveCategoryNamePaths(categories, [raw]);
    const row = match.id ? byId.get(match.id) : undefined;
    if (row) return { row, name: qualified(row) };
    if (match.failure === "ambiguous") {
      const candidates = match.candidates.join(", ");
      throw new BadRequestException(
        tr(
          "errors.categories.nameAmbiguous",
          `"${raw}" matches several of your categories: ${candidates}. Use the full name, as "Parent: Child".`,
          { name: raw, list: candidates },
        ),
      );
    }
    const suggestion = didYouMean(raw, categories.map(qualified));
    throw new NotFoundException(
      tr(
        "errors.categories.unknownName",
        `You have no category named "${raw}".${suggestion}`,
        {
          name: raw,
          suggestion,
        },
      ),
    );
  }

  /** The user's form, line ("number name") and tag names by id. */
  private async loadNames(m: EntityManager, userId: string): Promise<Names> {
    const forms = await m.getRepository(TaxForm).find({ where: { userId } });
    const lines = await m
      .getRepository(TaxFormLine)
      .find({ where: { userId } });
    const tags = await m.getRepository(Tag).find({ where: { userId } });
    return {
      forms: new Map(forms.map((f) => [f.id, f.name])),
      lines: new Map(
        lines.map((l) => [l.id, taxLineLabel(l.lineNumber, l.name)]),
      ),
      tags: new Map(tags.map((t) => [t.id, t.name])),
    };
  }

  /** Each tag name to its id (ignoring case), refusing an unknown one with the closest. */
  private resolveTags(names: Names, requested: readonly string[]): string[] {
    const byName = new Map(
      [...names.tags].map(([id, name]) => [name.toLowerCase(), id]),
    );
    const ids: string[] = [];
    for (const raw of requested) {
      const name = raw.trim();
      if (name === "") continue;
      const id = byName.get(name.toLowerCase());
      if (!id) {
        const suggestion = didYouMean(name, [...names.tags.values()]);
        throw new NotFoundException(
          tr("errors.tags.unknownName", `Unknown tag: ${name}.${suggestion}`, {
            name,
            suggestion,
          }),
        );
      }
      ids.push(id);
    }
    const distinct = normalizeTagIds(ids);
    if (distinct.length > MAX_CATEGORY_TAX_LINE_TAGS) {
      throw new BadRequestException(
        tr(
          "errors.categories.taxLineTagsLimit",
          `A tax form line requires at most ${MAX_CATEGORY_TAX_LINE_TAGS} tags.`,
          { max: MAX_CATEGORY_TAX_LINE_TAGS },
        ),
      );
    }
    return distinct;
  }

  /** The names of `ids`, in name order; a tag deleted since is left out. */
  private tagNames(names: Names, ids: readonly string[]): string[] {
    return ids
      .map((id) => names.tags.get(id))
      .filter((name): name is string => name !== undefined)
      .sort((a, b) => a.localeCompare(b));
  }
}
