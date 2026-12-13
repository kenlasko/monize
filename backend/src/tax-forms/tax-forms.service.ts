import { Injectable } from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { isUniqueViolationOf } from "../categories/category-classification";
import { withScopedDb } from "../common/db/scoped-db";
import { escapeLikePattern } from "../transactions/transaction-search.util";
import { TaxForm } from "./entities/tax-form.entity";
import { TaxFormLine } from "./entities/tax-form-line.entity";
import { CreateTaxFormDto } from "./dto/create-tax-form.dto";
import { UpdateTaxFormDto } from "./dto/update-tax-form.dto";
import { CreateTaxFormLineDto } from "./dto/create-tax-form-line.dto";
import {
  TAX_FORM_LINE_UNIQUE_INDEX,
  TAX_FORM_NAME_UNIQUE_INDEX,
  taxFormInUse,
  taxFormLineConflict,
  taxFormNameConflict,
  taxFormNotFound,
  taxFormReferencesChanged,
} from "./tax-form-errors";
import { compareTaxFormLines } from "./tax-line-order";

/** A line as the form list answers it. */
export interface TaxFormLineWithCount {
  id: string;
  taxFormId: string;
  lineNumber: string | null;
  name: string;
  externalRef: string | null;
  createdAt: Date;
  /** Categories naming this line. */
  categoryCount: number;
}

/** A form as the list answers it, with its lines. */
export interface TaxFormWithLines {
  id: string;
  name: string;
  description: string | null;
  jurisdiction: string | null;
  externalRef: string | null;
  createdAt: Date;
  /** Categories naming this form. */
  categoryCount: number;
  lines: TaxFormLineWithCount[];
}

/**
 * User-defined tax forms (docs/specs/category-tax-groups.md sections
 * 3 decisions 4 and 5, 5 and 8.2). Forms are reference data of their owner; a
 * category may be reported on several forms and lines (`category_tax_lines`,
 * issue #3016), each line only beside its own form (CT-2).
 */
@Injectable()
export class TaxFormsService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * The user's forms, each with its lines and the count of categories naming
   * the form and each line, in three queries whatever the number of forms.
   * With `search`, only forms whose name, or whose line's name or number,
   * contains the text (ignoring case); a form matched through its lines
   * carries only those lines, one matched by its own name carries them all.
   */
  async findAll(userId: string, search?: string): Promise<TaxFormWithLines[]> {
    const text = search?.trim();
    return withScopedDb(this.dataSource, async (m) => {
      const pattern = text ? `%${escapeLikePattern(text)}%` : null;
      const forms = await m
        .getRepository(TaxForm)
        .createQueryBuilder("f")
        .where("f.userId = :userId", { userId })
        .andWhere(
          pattern
            ? `(f.name ILIKE :pattern OR EXISTS (
                 SELECT 1 FROM tax_form_lines l
                  WHERE l.tax_form_id = f.id AND l.user_id = f.user_id
                    AND (l.name ILIKE :pattern OR l.line_number ILIKE :pattern)))`
            : "1 = 1",
          { pattern },
        )
        .orderBy("LOWER(f.name)", "ASC")
        .getMany();
      if (forms.length === 0) return [];
      const formIds = forms.map((f) => f.id);

      const lines = await m
        .getRepository(TaxFormLine)
        .createQueryBuilder("l")
        .where("l.userId = :userId", { userId })
        .andWhere("l.taxFormId IN (:...formIds)", { formIds })
        .getMany();
      // Numerically, "2" before "10": a SQL order on the text column would
      // put "10" and "104" first.
      lines.sort(compareTaxFormLines);

      const formCounts = await this.countBy(m, userId, "tax_form_id");
      const lineCounts = await this.countBy(m, userId, "tax_form_line_id");

      const nameMatches = (f: TaxForm) =>
        !text || f.name.toLowerCase().includes(text.toLowerCase());
      const lineMatches = (l: { name: string; lineNumber: string | null }) =>
        !text ||
        l.name.toLowerCase().includes(text.toLowerCase()) ||
        (l.lineNumber ?? "").toLowerCase().includes(text.toLowerCase());
      const linesByForm = new Map<string, TaxFormLineWithCount[]>();
      for (const line of lines) {
        const list = linesByForm.get(line.taxFormId) ?? [];
        list.push({
          id: line.id,
          taxFormId: line.taxFormId,
          lineNumber: line.lineNumber,
          name: line.name,
          externalRef: line.externalRef,
          createdAt: line.createdAt,
          categoryCount: lineCounts.get(line.id) ?? 0,
        });
        linesByForm.set(line.taxFormId, list);
      }
      return forms.map((f) => {
        const own = linesByForm.get(f.id) ?? [];
        const kept = nameMatches(f) ? own : own.filter(lineMatches);
        return {
          id: f.id,
          name: f.name,
          description: f.description,
          jurisdiction: f.jurisdiction,
          externalRef: f.externalRef,
          createdAt: f.createdAt,
          categoryCount: formCounts.get(f.id) ?? 0,
          lines: kept,
        };
      });
    });
  }

  async findOne(userId: string, id: string): Promise<TaxForm> {
    return withScopedDb(this.dataSource, async (m) => {
      const form = await m
        .getRepository(TaxForm)
        .findOne({ where: { id, userId } });
      if (!form) throw taxFormNotFound(id);
      return form;
    });
  }

  /**
   * Create a form, and with it `lines` (the assistant's `create_tax_form`
   * card) in the same transaction: a line refused by the unique index on
   * number and name rolls the form back too.
   */
  async create(
    userId: string,
    dto: CreateTaxFormDto,
    lines: readonly CreateTaxFormLineDto[] = [],
  ): Promise<TaxForm> {
    return withScopedDb(this.dataSource, async (m) => {
      await this.assertNameFree(m, userId, dto.name);
      const form = await this.saveMappingConflict(
        m,
        m.getRepository(TaxForm).create({
          userId,
          name: dto.name,
          description: dto.description ?? null,
          jurisdiction: dto.jurisdiction ?? null,
          externalRef: dto.externalRef ?? null,
        }),
      );
      const lineRepo = m.getRepository(TaxFormLine);
      for (const line of lines) {
        const lineNumber = line.lineNumber ?? null;
        try {
          await lineRepo.save(
            lineRepo.create({
              userId,
              taxFormId: form.id,
              name: line.name,
              lineNumber,
              externalRef: line.externalRef ?? null,
            }),
          );
        } catch (error) {
          if (isUniqueViolationOf(error, TAX_FORM_LINE_UNIQUE_INDEX)) {
            throw taxFormLineConflict(line.name, lineNumber);
          }
          throw error;
        }
      }
      return form;
    });
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateTaxFormDto,
  ): Promise<TaxForm> {
    return withScopedDb(this.dataSource, async (m) => {
      const form = await m.getRepository(TaxForm).findOne({
        where: { id, userId },
        lock: { mode: "pessimistic_write" },
      });
      if (!form) throw taxFormNotFound(id);
      if (dto.name !== undefined && dto.name !== form.name) {
        await this.assertNameFree(m, userId, dto.name, id);
        form.name = dto.name;
      }
      if (dto.description !== undefined) form.description = dto.description;
      if (dto.jurisdiction !== undefined) form.jurisdiction = dto.jurisdiction;
      if (dto.externalRef !== undefined) form.externalRef = dto.externalRef;
      return this.saveMappingConflict(m, form);
    });
  }

  /**
   * Delete a form and its lines. A form categories name answers 409 with the
   * count unless `clearReferences`, which deletes it anyway: the foreign
   * keys' `ON DELETE CASCADE` delete the categories' links to the form and
   * its lines; each category keeps its other links. The form row is locked
   * first (CONC-011): a category write naming the form or one of its lines
   * holds `FOR KEY SHARE` on it until its commit, so the count is of every
   * category the delete then clears, and a write after the lock waits and is
   * refused by the foreign key.
   */
  async remove(
    userId: string,
    id: string,
    clearReferences = false,
    /**
     * The categories a confirmation card showed losing the reference: a
     * deletion that would clear more is refused before anything is deleted.
     */
    expectedCategories?: number,
  ): Promise<{ categoriesCleared: number }> {
    return withScopedDb(this.dataSource, async (m) => {
      const repo = m.getRepository(TaxForm);
      const form = await repo.findOne({
        where: { id, userId },
        lock: { mode: "pessimistic_write" },
      });
      if (!form) throw taxFormNotFound(id);
      const [row] =
        ((await m.query(
          `SELECT COUNT(DISTINCT category_id)::int AS n
             FROM category_tax_lines
            WHERE user_id = $1 AND tax_form_id = $2`,
          [userId, id],
        )) as { n: number }[] | undefined) ?? [];
      const categoriesCleared = Number(row?.n ?? 0);
      if (categoriesCleared > 0 && !clearReferences) {
        throw taxFormInUse(categoriesCleared);
      }
      if (
        expectedCategories !== undefined &&
        categoriesCleared > expectedCategories
      ) {
        throw taxFormReferencesChanged(categoriesCleared, expectedCategories);
      }
      await repo.delete({ id, userId });
      return { categoriesCleared };
    });
  }

  private async countBy(
    m: EntityManager,
    userId: string,
    column: "tax_form_id" | "tax_form_line_id",
  ): Promise<Map<string, number>> {
    const rows: { id: string; n: number }[] =
      (await m.query(
        `SELECT ${column} AS id, COUNT(DISTINCT category_id)::int AS n
           FROM category_tax_lines
          WHERE user_id = $1 AND ${column} IS NOT NULL
          GROUP BY ${column}`,
        [userId],
      )) ?? [];
    return new Map(rows.map((r) => [r.id, Number(r.n)]));
  }

  private async assertNameFree(
    m: EntityManager,
    userId: string,
    name: string,
    excludeId?: string,
  ): Promise<void> {
    const qb = m
      .getRepository(TaxForm)
      .createQueryBuilder("f")
      .where("f.userId = :userId", { userId })
      .andWhere("LOWER(f.name) = LOWER(:name)", { name });
    if (excludeId) qb.andWhere("f.id != :excludeId", { excludeId });
    if (await qb.getOne()) throw taxFormNameConflict(name);
  }

  /** Save; a concurrent form of the same name loses on the unique index. */
  private async saveMappingConflict(
    m: EntityManager,
    form: TaxForm,
  ): Promise<TaxForm> {
    try {
      return await m.getRepository(TaxForm).save(form);
    } catch (error) {
      if (isUniqueViolationOf(error, TAX_FORM_NAME_UNIQUE_INDEX)) {
        throw taxFormNameConflict(form.name);
      }
      throw error;
    }
  }
}
