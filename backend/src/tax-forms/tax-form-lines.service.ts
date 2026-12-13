import { Injectable } from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { isUniqueViolationOf } from "../categories/category-classification";
import { withScopedDb } from "../common/db/scoped-db";
import { TaxForm } from "./entities/tax-form.entity";
import { TaxFormLine } from "./entities/tax-form-line.entity";
import { CreateTaxFormLineDto } from "./dto/create-tax-form-line.dto";
import { UpdateTaxFormLineDto } from "./dto/update-tax-form-line.dto";
import {
  TAX_FORM_LINE_UNIQUE_INDEX,
  taxFormLineConflict,
  taxFormLineInUse,
  taxFormLineNotFound,
  taxFormNotFound,
  taxFormReferencesChanged,
} from "./tax-form-errors";
import { TaxFormLineWithCount } from "./tax-forms.service";
import { compareTaxFormLines } from "./tax-line-order";

/**
 * The lines of a tax form (docs/specs/category-tax-groups.md section
 * 8.2). A line belongs to one form of its owner for life; a category's link
 * names a line only together with its form (CT-2).
 */
@Injectable()
export class TaxFormLinesService {
  constructor(private readonly dataSource: DataSource) {}

  async findAll(
    userId: string,
    formId: string,
  ): Promise<TaxFormLineWithCount[]> {
    return withScopedDb(this.dataSource, async (m) => {
      await this.assertFormOwned(m, userId, formId);
      const lines = await m.getRepository(TaxFormLine).find({
        where: { userId, taxFormId: formId },
      });
      const counts: { id: string; n: number }[] =
        (await m.query(
          `SELECT tax_form_line_id AS id, COUNT(DISTINCT category_id)::int AS n
             FROM category_tax_lines
            WHERE user_id = $1 AND tax_form_id = $2
              AND tax_form_line_id IS NOT NULL
            GROUP BY tax_form_line_id`,
          [userId, formId],
        )) ?? [];
      const countById = new Map(counts.map((c) => [c.id, Number(c.n)]));
      return lines.sort(compareTaxFormLines).map((l) => ({
        id: l.id,
        taxFormId: l.taxFormId,
        lineNumber: l.lineNumber,
        name: l.name,
        externalRef: l.externalRef,
        createdAt: l.createdAt,
        categoryCount: countById.get(l.id) ?? 0,
      }));
    });
  }

  async findOne(
    userId: string,
    formId: string,
    lineId: string,
  ): Promise<TaxFormLine> {
    return withScopedDb(this.dataSource, async (m) => {
      const line = await m
        .getRepository(TaxFormLine)
        .findOne({ where: { id: lineId, taxFormId: formId, userId } });
      if (!line) throw taxFormLineNotFound(lineId);
      return line;
    });
  }

  async create(
    userId: string,
    formId: string,
    dto: CreateTaxFormLineDto,
  ): Promise<TaxFormLine> {
    return withScopedDb(this.dataSource, async (m) => {
      // Locked, so the form cannot be deleted between the check and the insert.
      await this.assertFormOwned(m, userId, formId, true);
      const lineNumber = dto.lineNumber ?? null;
      await this.assertLineFree(m, formId, dto.name, lineNumber);
      return this.saveMappingConflict(
        m,
        m.getRepository(TaxFormLine).create({
          userId,
          taxFormId: formId,
          name: dto.name,
          lineNumber,
          externalRef: dto.externalRef ?? null,
        }),
      );
    });
  }

  async update(
    userId: string,
    formId: string,
    lineId: string,
    dto: UpdateTaxFormLineDto,
  ): Promise<TaxFormLine> {
    return withScopedDb(this.dataSource, async (m) => {
      const line = await m.getRepository(TaxFormLine).findOne({
        where: { id: lineId, taxFormId: formId, userId },
        lock: { mode: "pessimistic_write" },
      });
      if (!line) throw taxFormLineNotFound(lineId);
      const name = dto.name ?? line.name;
      const lineNumber =
        dto.lineNumber !== undefined ? dto.lineNumber : line.lineNumber;
      if (name !== line.name || lineNumber !== line.lineNumber) {
        await this.assertLineFree(m, formId, name, lineNumber, lineId);
      }
      line.name = name;
      line.lineNumber = lineNumber;
      if (dto.externalRef !== undefined) line.externalRef = dto.externalRef;
      return this.saveMappingConflict(m, line);
    });
  }

  /**
   * Delete a line. One categories name answers 409 with the count unless
   * `clearReferences`; the foreign key's `ON DELETE CASCADE` then deletes the
   * categories' links to that line, and each keeps its other links. The line
   * row is locked first, as a form's is (CONC-011).
   */
  async remove(
    userId: string,
    formId: string,
    lineId: string,
    clearReferences = false,
    /**
     * The categories a confirmation card showed losing the reference: a
     * deletion that would clear more is refused before anything is deleted.
     */
    expectedCategories?: number,
  ): Promise<{ categoriesCleared: number }> {
    return withScopedDb(this.dataSource, async (m) => {
      const repo = m.getRepository(TaxFormLine);
      const line = await repo.findOne({
        where: { id: lineId, taxFormId: formId, userId },
        lock: { mode: "pessimistic_write" },
      });
      if (!line) throw taxFormLineNotFound(lineId);
      const [row] =
        ((await m.query(
          `SELECT COUNT(DISTINCT category_id)::int AS n
             FROM category_tax_lines
            WHERE user_id = $1 AND tax_form_line_id = $2`,
          [userId, lineId],
        )) as { n: number }[] | undefined) ?? [];
      const categoriesCleared = Number(row?.n ?? 0);
      if (categoriesCleared > 0 && !clearReferences) {
        throw taxFormLineInUse(categoriesCleared);
      }
      if (
        expectedCategories !== undefined &&
        categoriesCleared > expectedCategories
      ) {
        throw taxFormReferencesChanged(categoriesCleared, expectedCategories);
      }
      await repo.delete({ id: lineId, userId });
      return { categoriesCleared };
    });
  }

  private async assertFormOwned(
    m: EntityManager,
    userId: string,
    formId: string,
    lock = false,
  ): Promise<void> {
    const found = await m.getRepository(TaxForm).findOne({
      where: { id: formId, userId },
      select: ["id"],
      ...(lock && { lock: { mode: "pessimistic_read" as const } }),
    });
    if (!found) throw taxFormNotFound(formId);
  }

  private async assertLineFree(
    m: EntityManager,
    formId: string,
    name: string,
    lineNumber: string | null,
    excludeId?: string,
  ): Promise<void> {
    const qb = m
      .getRepository(TaxFormLine)
      .createQueryBuilder("l")
      .where("l.taxFormId = :formId", { formId })
      .andWhere("LOWER(l.name) = LOWER(:name)", { name })
      .andWhere("LOWER(COALESCE(l.lineNumber, '')) = LOWER(:lineNumber)", {
        lineNumber: lineNumber ?? "",
      });
    if (excludeId) qb.andWhere("l.id != :excludeId", { excludeId });
    if (await qb.getOne()) throw taxFormLineConflict(name, lineNumber);
  }

  /** Save; a concurrent line of the same number and name loses on the index. */
  private async saveMappingConflict(
    m: EntityManager,
    line: TaxFormLine,
  ): Promise<TaxFormLine> {
    try {
      return await m.getRepository(TaxFormLine).save(line);
    } catch (error) {
      if (isUniqueViolationOf(error, TAX_FORM_LINE_UNIQUE_INDEX)) {
        throw taxFormLineConflict(line.name, line.lineNumber);
      }
      throw error;
    }
  }
}
