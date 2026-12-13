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
import { BulkCreateSkip, bulkSkipReason } from "../common/bulk-create.types";
import type {
  AiActionPreviewRow,
  BatchTaxFormRow,
} from "../ai/actions/ai-action.types";
import { TaxForm } from "./entities/tax-form.entity";
import { TaxFormLine } from "./entities/tax-form-line.entity";
import { TaxFormsService } from "./tax-forms.service";
import { taxFormLineConflict, taxFormNameConflict } from "./tax-form-errors";
import { TAX_FORM_NAME_MAX } from "./tax-form-limits";
import {
  CreateTaxFormLinePreview,
  CreateTaxFormPreview,
  DeleteTaxFormLinePreview,
  DeleteTaxFormPreview,
  ManageTaxFormOperation,
  ManageTaxFormRow,
  TaxFormPreview,
  UpdateTaxFormLinePreview,
  UpdateTaxFormPreview,
  taxFormCommitRow,
  taxFormPreviewRow,
  taxLineLabel,
} from "./tax-form-tool.types";

/** Most forms one `list` answer carries; `truncated` says when there were more. */
export const LLM_TAX_FORMS_MAX = 100;

/** One form as the `manage_tax_forms` list reads it. */
export interface LlmTaxForm {
  name: string;
  description: string | null;
  jurisdiction: string | null;
  /** Categories naming the form. */
  categoryCount: number;
  lines: { lineNumber: string | null; name: string; categoryCount: number }[];
}

export interface LlmTaxFormsResult {
  forms: LlmTaxForm[];
  /** Forms that matched, before the cap. */
  total: number;
  truncated: boolean;
}

export interface PrepareTaxFormsResult {
  okPreviews: TaxFormPreview[];
  okRows: BatchTaxFormRow[];
  previewRows: AiActionPreviewRow[];
  okIndex: number[];
  skipped: BulkCreateSkip[];
}

/** Text as the REST DTOs store it: angle brackets stripped, trimmed. */
function clean(raw: string): string {
  return sanitizeHtmlString(raw).trim();
}

/** undefined: not given; null: cleared (an empty string); else the text. */
function cleanOptional(raw: string | undefined): string | null | undefined {
  if (raw === undefined) return undefined;
  const text = clean(raw);
  return text === "" ? null : text;
}

/** The identity the unique index on a form's lines compares, ignoring case. */
function lineKey(name: string, lineNumber: string | null): string {
  return `${name.toLowerCase()}|${(lineNumber ?? "").toLowerCase()}`;
}

/**
 * Name resolution, previews and the list read for `manage_tax_forms`, shared
 * by the assistant's executor and the MCP tool so the two surfaces refuse and
 * propose alike. A form is named, never addressed by id (names are unique per
 * user ignoring case, `uq_tax_forms_user_name`); a line is named within its
 * form by its name, its number or both. Every check here is repeated by the
 * write (`TaxFormsService` and `TaxFormLinesService` refuse a taken name or
 * line inside their own transaction), so a card that went stale is refused at
 * confirm, never half-applied.
 */
@Injectable()
export class TaxFormToolPrepService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly taxFormsService: TaxFormsService,
  ) {}

  /** The user's forms with their lines and category counts, as the tools read them. */
  async list(userId: string, search?: string): Promise<LlmTaxFormsResult> {
    const all = await this.taxFormsService.findAll(userId, search);
    return {
      forms: all.slice(0, LLM_TAX_FORMS_MAX).map((f) => ({
        name: f.name,
        description: f.description,
        jurisdiction: f.jurisdiction,
        categoryCount: f.categoryCount,
        lines: f.lines.map((l) => ({
          lineNumber: l.lineNumber,
          name: l.name,
          categoryCount: l.categoryCount,
        })),
      })),
      total: all.length,
      truncated: all.length > LLM_TAX_FORMS_MAX,
    };
  }

  /**
   * One item's preview. `freed` (a batch's) holds the forms and lines an
   * earlier row of the same batch renames away: their current name or number
   * is free by the time this row commits, since a batch commits in order.
   */
  prepareOne(
    userId: string,
    operation: ManageTaxFormOperation,
    row: ManageTaxFormRow,
    freed: ReadonlySet<string> = new Set(),
  ): Promise<TaxFormPreview> {
    return withScopedDb(this.dataSource, async (m) => {
      if (row.line === undefined) {
        if (operation === "create") return this.createForm(m, userId, row);
        if (operation === "update") {
          return this.updateForm(m, userId, row, freed);
        }
        return this.deleteForm(m, userId, row);
      }
      const form = await this.resolveForm(m, userId, row.form);
      if (operation === "create") return this.createLine(m, form, row);
      if (operation === "update") {
        return this.updateLine(m, form, row, freed);
      }
      return this.deleteLine(m, userId, form, row);
    });
  }

  /**
   * Every row of a batch, best-effort: a row that cannot be prepared is
   * skipped with its reason, and so is a row naming a form or line an earlier
   * row of the same batch already creates or acts on (the second write would
   * be refused, or act on what the first changed). A row may take a name or a
   * line's number and name that an earlier row renames away: the batch
   * commits in order, so the earlier row has freed it.
   */
  async prepareMany(
    userId: string,
    operation: ManageTaxFormOperation,
    rows: ManageTaxFormRow[],
  ): Promise<PrepareTaxFormsResult> {
    const result: PrepareTaxFormsResult = {
      okPreviews: [],
      okRows: [],
      previewRows: [],
      okIndex: [],
      skipped: [],
    };
    const claimed = new Set<string>();
    const freed = new Set<string>();
    for (const [index, row] of rows.entries()) {
      try {
        const preview = await this.prepareOne(userId, operation, row, freed);
        const keys = this.claimedKeys(preview);
        if (keys.some((key) => claimed.has(key))) {
          throw new BadRequestException(
            tr(
              "errors.taxForms.repeatedInBatch",
              "Another item in this request already names this tax form or line.",
            ),
          );
        }
        keys.forEach((key) => claimed.add(key));
        const renamedAway = this.renamedAway(preview);
        if (renamedAway) freed.add(renamedAway);
        result.okPreviews.push(preview);
        result.okRows.push(taxFormCommitRow(preview));
        result.okIndex.push(index);
        result.previewRows.push(taxFormPreviewRow(preview));
      } catch (err) {
        const reason = bulkSkipReason(err);
        result.skipped.push({ index, reason });
        result.previewRows.push({
          status: "error",
          name: row.line ?? row.form ?? null,
          error: reason,
        });
      }
    }
    return result;
  }

  private async createForm(
    m: EntityManager,
    userId: string,
    row: ManageTaxFormRow,
  ): Promise<CreateTaxFormPreview> {
    const name = this.cleanName(row.form);
    if (await this.findForm(m, userId, name)) throw taxFormNameConflict(name);
    const seen = new Set<string>();
    const lines = (row.lines ?? []).map((input) => {
      const line = {
        name: this.cleanName(input.name),
        lineNumber: cleanOptional(input.lineNumber) ?? null,
      };
      const key = lineKey(line.name, line.lineNumber);
      if (seen.has(key)) throw taxFormLineConflict(line.name, line.lineNumber);
      seen.add(key);
      return line;
    });
    return {
      type: "create_tax_form",
      name,
      description: cleanOptional(row.description) ?? null,
      jurisdiction: cleanOptional(row.jurisdiction) ?? null,
      lines,
    };
  }

  private async updateForm(
    m: EntityManager,
    userId: string,
    row: ManageTaxFormRow,
    freed: ReadonlySet<string>,
  ): Promise<UpdateTaxFormPreview> {
    const form = await this.resolveForm(m, userId, row.form);
    const preview: UpdateTaxFormPreview = {
      type: "update_tax_form",
      taxFormId: form.id,
      currentName: form.name,
    };
    if (row.newName !== undefined) {
      const name = this.cleanName(row.newName);
      if (name !== form.name) {
        const other = await this.findForm(m, userId, name);
        if (other && other.id !== form.id && !freed.has(other.id)) {
          throw taxFormNameConflict(name);
        }
        preview.name = name;
      }
    }
    const description = cleanOptional(row.description);
    if (description !== undefined && description !== form.description) {
      preview.description = description;
    }
    const jurisdiction = cleanOptional(row.jurisdiction);
    if (jurisdiction !== undefined && jurisdiction !== form.jurisdiction) {
      preview.jurisdiction = jurisdiction;
    }
    if (
      preview.name === undefined &&
      preview.description === undefined &&
      preview.jurisdiction === undefined
    ) {
      throw new BadRequestException(
        tr(
          "errors.taxForms.noChange",
          `The tax form "${form.name}" already has these values: give a newName, description or jurisdiction that differs.`,
          { name: form.name },
        ),
      );
    }
    return preview;
  }

  private async deleteForm(
    m: EntityManager,
    userId: string,
    row: ManageTaxFormRow,
  ): Promise<DeleteTaxFormPreview> {
    const form = await this.resolveForm(m, userId, row.form);
    const lineCount = await m
      .getRepository(TaxFormLine)
      .count({ where: { userId, taxFormId: form.id } });
    return {
      type: "delete_tax_form",
      taxFormId: form.id,
      name: form.name,
      lineCount,
      categoryCount: await this.countCategories(
        m,
        userId,
        "tax_form_id",
        form.id,
      ),
    };
  }

  private async createLine(
    m: EntityManager,
    form: TaxForm,
    row: ManageTaxFormRow,
  ): Promise<CreateTaxFormLinePreview> {
    const name = this.cleanName(row.line ?? "");
    const lineNumber = cleanOptional(row.lineNumber) ?? null;
    const lines = await this.linesOf(m, form);
    if (
      lines.some(
        (l) => lineKey(l.name, l.lineNumber) === lineKey(name, lineNumber),
      )
    ) {
      throw taxFormLineConflict(name, lineNumber);
    }
    return {
      type: "create_tax_form_line",
      taxFormId: form.id,
      formName: form.name,
      name,
      lineNumber,
    };
  }

  private async updateLine(
    m: EntityManager,
    form: TaxForm,
    row: ManageTaxFormRow,
    freed: ReadonlySet<string>,
  ): Promise<UpdateTaxFormLinePreview> {
    const lines = await this.linesOf(m, form);
    const line = this.resolveLine(form, lines, row.line ?? "");
    const preview: UpdateTaxFormLinePreview = {
      type: "update_tax_form_line",
      taxFormId: form.id,
      formName: form.name,
      lineId: line.id,
      currentName: line.name,
      currentLineNumber: line.lineNumber,
    };
    if (row.newName !== undefined) {
      const name = this.cleanName(row.newName);
      if (name !== line.name) preview.name = name;
    }
    const lineNumber = cleanOptional(row.lineNumber);
    if (lineNumber !== undefined && lineNumber !== line.lineNumber) {
      preview.lineNumber = lineNumber;
    }
    if (preview.name === undefined && preview.lineNumber === undefined) {
      const label = taxLineLabel(line.lineNumber, line.name);
      throw new BadRequestException(
        tr(
          "errors.taxForms.lineNoChange",
          `The line "${label}" already has these values: give a newName or lineNumber that differs.`,
          { line: label },
        ),
      );
    }
    const name = preview.name ?? line.name;
    const number =
      preview.lineNumber !== undefined ? preview.lineNumber : line.lineNumber;
    if (
      lines.some(
        (l) =>
          l.id !== line.id &&
          !freed.has(l.id) &&
          lineKey(l.name, l.lineNumber) === lineKey(name, number),
      )
    ) {
      throw taxFormLineConflict(name, number);
    }
    return preview;
  }

  private async deleteLine(
    m: EntityManager,
    userId: string,
    form: TaxForm,
    row: ManageTaxFormRow,
  ): Promise<DeleteTaxFormLinePreview> {
    const line = this.resolveLine(
      form,
      await this.linesOf(m, form),
      row.line ?? "",
    );
    return {
      type: "delete_tax_form_line",
      taxFormId: form.id,
      formName: form.name,
      lineId: line.id,
      name: line.name,
      lineNumber: line.lineNumber,
      categoryCount: await this.countCategories(
        m,
        userId,
        "tax_form_line_id",
        line.id,
      ),
    };
  }

  /**
   * The form or line whose current name (or number and name) an edit gives
   * up, so a later row of the batch may take it; a change of case only frees
   * nothing, since names compare ignoring case.
   */
  private renamedAway(preview: TaxFormPreview): string | null {
    if (preview.type === "update_tax_form") {
      return preview.name !== undefined &&
        preview.name.toLowerCase() !== preview.currentName.toLowerCase()
        ? preview.taxFormId
        : null;
    }
    if (preview.type === "update_tax_form_line") {
      const name = preview.name ?? preview.currentName;
      const number =
        preview.lineNumber !== undefined
          ? preview.lineNumber
          : preview.currentLineNumber;
      return lineKey(name, number) !==
        lineKey(preview.currentName, preview.currentLineNumber)
        ? preview.lineId
        : null;
    }
    return null;
  }

  /** What a preview creates or acts on, for the batch's repeat check. */
  private claimedKeys(preview: TaxFormPreview): string[] {
    switch (preview.type) {
      case "create_tax_form":
        return [`form:${preview.name.toLowerCase()}`];
      case "update_tax_form":
        return [
          `formId:${preview.taxFormId}`,
          ...(preview.name !== undefined
            ? [`form:${preview.name.toLowerCase()}`]
            : []),
        ];
      case "delete_tax_form":
        return [`formId:${preview.taxFormId}`];
      case "create_tax_form_line":
        return [
          `line:${preview.taxFormId}:${lineKey(preview.name, preview.lineNumber)}`,
        ];
      case "update_tax_form_line": {
        const name = preview.name ?? preview.currentName;
        const number =
          preview.lineNumber !== undefined
            ? preview.lineNumber
            : preview.currentLineNumber;
        return [
          `lineId:${preview.lineId}`,
          `line:${preview.taxFormId}:${lineKey(name, number)}`,
        ];
      }
      case "delete_tax_form_line":
        return [`lineId:${preview.lineId}`];
    }
  }

  private findForm(
    m: EntityManager,
    userId: string,
    name: string,
  ): Promise<TaxForm | null> {
    return m
      .getRepository(TaxForm)
      .createQueryBuilder("f")
      .where("f.userId = :userId", { userId })
      .andWhere("LOWER(f.name) = LOWER(:name)", { name })
      .getOne();
  }

  /**
   * The user's form of this name (ignoring case), or a refusal naming the
   * closest. Also `manage_category_tax_lines`' form lookup.
   */
  async resolveForm(
    m: EntityManager,
    userId: string,
    raw: string,
  ): Promise<TaxForm> {
    // Matched as names are stored (markup stripped), so a name created from
    // this same text is found by it.
    const name = clean(raw);
    const form = name ? await this.findForm(m, userId, name) : null;
    if (form) return form;
    const all = (
      await m.getRepository(TaxForm).find({ where: { userId } })
    ).map((f) => f.name);
    const suggestion = didYouMean(name, all);
    throw new NotFoundException(
      tr(
        "errors.taxForms.unknownName",
        `Unknown tax form: ${name}.${suggestion}`,
        {
          name,
          suggestion,
        },
      ),
    );
  }

  linesOf(m: EntityManager, form: TaxForm): Promise<TaxFormLine[]> {
    return m
      .getRepository(TaxFormLine)
      .find({ where: { userId: form.userId, taxFormId: form.id } });
  }

  /**
   * The form's line named by its name, its number or "number name" (ignoring
   * case). Text matching more than one line is refused with each of them, so a
   * guess never picks one: "number name" tells them apart, since a form's lines
   * are unique on the two together. Also `manage_category_tax_lines`' line
   * lookup.
   */
  resolveLine(form: TaxForm, lines: TaxFormLine[], raw: string): TaxFormLine {
    const typed = clean(raw);
    const text = typed.toLowerCase();
    const label = (l: TaxFormLine) => taxLineLabel(l.lineNumber, l.name);
    const matches = text
      ? lines.filter(
          (l) =>
            l.name.toLowerCase() === text ||
            (l.lineNumber ?? "").toLowerCase() === text ||
            label(l).toLowerCase() === text,
        )
      : [];
    const exact = matches.filter((l) => label(l).toLowerCase() === text);
    if (matches.length === 1) return matches[0];
    if (exact.length === 1) return exact[0];
    if (matches.length > 1) {
      const candidates = matches.map(label).join(", ");
      throw new BadRequestException(
        tr(
          "errors.taxForms.lineAmbiguous",
          `"${typed}" matches more than one line of ${form.name}: ${candidates}. Name the line as "number name".`,
          { line: typed, form: form.name, candidates },
        ),
      );
    }
    const suggestion = didYouMean(typed, lines.map(label));
    throw new NotFoundException(
      tr(
        "errors.taxForms.unknownLine",
        `${form.name} has no line "${typed}".${suggestion}`,
        { line: typed, form: form.name, suggestion },
      ),
    );
  }

  private async countCategories(
    m: EntityManager,
    userId: string,
    column: "tax_form_id" | "tax_form_line_id",
    id: string,
  ): Promise<number> {
    const [row] =
      ((await m.query(
        // Categories, not links: one category on two lines of a form is one
        // (category_tax_lines, issue #3016).
        `SELECT COUNT(DISTINCT category_id)::int AS n FROM category_tax_lines
          WHERE user_id = $1 AND ${column} = $2`,
        [userId, id],
      )) as { n: number }[] | undefined) ?? [];
    return Number(row?.n ?? 0);
  }

  private cleanName(raw: string): string {
    const name = clean(raw);
    if (!name) {
      throw new BadRequestException(
        tr("errors.taxForms.nameRequired", "A tax form or line needs a name."),
      );
    }
    // The REST DTOs' cap: a longer name would be shown on a card that confirm
    // then refuses (`line` itself may be longer, to hold "number name").
    if (name.length > TAX_FORM_NAME_MAX) {
      throw new BadRequestException(
        tr(
          "errors.taxForms.nameTooLong",
          `A tax form or line name is at most ${TAX_FORM_NAME_MAX} characters.`,
          { max: TAX_FORM_NAME_MAX },
        ),
      );
    }
    return name;
  }
}
