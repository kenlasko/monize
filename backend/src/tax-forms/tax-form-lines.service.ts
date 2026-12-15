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
} from "./tax-form-errors";
import {
  NO_TAX_FORM_REFERENCES,
  TaxFormDeleteExpectation,
  TaxFormDeleteResult,
  countTaxFormReferences,
  countTaxFormReferencesBy,
  deleteResult,
  refuseTaxFormDelete,
} from "./tax-form-references";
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
      const countById = await countTaxFormReferencesBy(
        m,
        userId,
        "tax_form_line_id",
        formId,
      );
      return lines.sort(compareTaxFormLines).map((l) => {
        const counts = countById.get(l.id) ?? NO_TAX_FORM_REFERENCES;
        return {
          id: l.id,
          taxFormId: l.taxFormId,
          lineNumber: l.lineNumber,
          name: l.name,
          externalRef: l.externalRef,
          createdAt: l.createdAt,
          categoryCount: counts.categories,
          retirementKindCount: counts.retirementKinds,
        };
      });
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
   * Delete a line. One that categories or retirement plan contribution kinds
   * name answers 409 with both counts unless `clearReferences`; the foreign
   * keys then delete the categories' links to that line (`ON DELETE CASCADE`,
   * each keeping its other links) and clear the kinds' line (`ON DELETE SET
   * NULL`, each keeping its form and treatment). The line row is locked
   * first, as a form's is (CONC-011). `expected` carries the counts a
   * confirmation showed: a delete that would clear more of either is refused
   * before anything is deleted. `byDelegate`: refused (403) while any kind
   * names the line, and answered with no kind count, as a form's delete.
   */
  async remove(
    userId: string,
    formId: string,
    lineId: string,
    clearReferences = false,
    expected: TaxFormDeleteExpectation = {},
    byDelegate = false,
  ): Promise<TaxFormDeleteResult> {
    return withScopedDb(this.dataSource, async (m) => {
      const repo = m.getRepository(TaxFormLine);
      const line = await repo.findOne({
        where: { id: lineId, taxFormId: formId, userId },
        lock: { mode: "pessimistic_write" },
      });
      if (!line) throw taxFormLineNotFound(lineId);
      const counts = await countTaxFormReferences(
        m,
        userId,
        "tax_form_line_id",
        lineId,
      );
      refuseTaxFormDelete(
        counts,
        clearReferences,
        expected,
        taxFormLineInUse,
        byDelegate,
      );
      await repo.delete({ id: lineId, userId });
      return deleteResult(counts, byDelegate);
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
