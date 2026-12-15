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
  /** Retirement plan contribution kinds reporting on this line. */
  retirementKindCount: number;
}

/** A form as the list answers it, with its lines. */
export interface TaxFormWithLines {
  id: string;
  name: string;
  description: string | null;
  jurisdiction: string | null;
  externalRef: string | null;
  createdAt: Date;
  /** Categories naming this form or one of its lines. */
  categoryCount: number;
  /** Retirement plan contribution kinds reporting on this form or one of its lines. */
  retirementKindCount: number;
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
   * The user's forms, each with its lines and the counts of categories and of
   * retirement plan contribution kinds naming the form and each line, in a
   * fixed number of queries whatever the number of forms.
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

      const formCounts = await countTaxFormReferencesBy(
        m,
        userId,
        "tax_form_id",
      );
      const lineCounts = await countTaxFormReferencesBy(
        m,
        userId,
        "tax_form_line_id",
      );

      const nameMatches = (f: TaxForm) =>
        !text || f.name.toLowerCase().includes(text.toLowerCase());
      const lineMatches = (l: { name: string; lineNumber: string | null }) =>
        !text ||
        l.name.toLowerCase().includes(text.toLowerCase()) ||
        (l.lineNumber ?? "").toLowerCase().includes(text.toLowerCase());
      const linesByForm = new Map<string, TaxFormLineWithCount[]>();
      for (const line of lines) {
        const list = linesByForm.get(line.taxFormId) ?? [];
        const counts = lineCounts.get(line.id) ?? NO_TAX_FORM_REFERENCES;
        list.push({
          id: line.id,
          taxFormId: line.taxFormId,
          lineNumber: line.lineNumber,
          name: line.name,
          externalRef: line.externalRef,
          createdAt: line.createdAt,
          categoryCount: counts.categories,
          retirementKindCount: counts.retirementKinds,
        });
        linesByForm.set(line.taxFormId, list);
      }
      return forms.map((f) => {
        const own = linesByForm.get(f.id) ?? [];
        const kept = nameMatches(f) ? own : own.filter(lineMatches);
        const counts = formCounts.get(f.id) ?? NO_TAX_FORM_REFERENCES;
        return {
          id: f.id,
          name: f.name,
          description: f.description,
          jurisdiction: f.jurisdiction,
          externalRef: f.externalRef,
          createdAt: f.createdAt,
          categoryCount: counts.categories,
          retirementKindCount: counts.retirementKinds,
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
   * Delete a form and its lines. A form that categories or retirement plan
   * contribution kinds name (itself or one of its lines) answers 409 with both
   * counts unless `clearReferences`, which deletes it anyway: the foreign
   * keys' `ON DELETE CASCADE` delete the categories' links to the form and its
   * lines, each category keeping its other links, and `ON DELETE SET NULL`
   * clears the kinds' form and line (the kind keeps its treatment and reports
   * in Unassigned, docs/specs/retirement-accounts.md section 6.4). The form
   * row is locked first (CONC-011): a category or kind write naming the form or
   * one of its lines holds `FOR KEY SHARE` on it until its commit, so the
   * counts are of everything the delete then clears, and a write after the
   * lock waits and is refused by the foreign key. `expected` carries the
   * counts a confirmation showed: a delete that would clear more of either is
   * refused before anything is deleted. `byDelegate` (an acting delegate's
   * request): a form any kind names is refused (403) under the same lock,
   * since plans are owner-only (docs/specs/retirement-accounts.md decision
   * 13), and the answer carries no kind count.
   */
  async remove(
    userId: string,
    id: string,
    clearReferences = false,
    expected: TaxFormDeleteExpectation = {},
    byDelegate = false,
  ): Promise<TaxFormDeleteResult> {
    return withScopedDb(this.dataSource, async (m) => {
      const repo = m.getRepository(TaxForm);
      const form = await repo.findOne({
        where: { id, userId },
        lock: { mode: "pessimistic_write" },
      });
      if (!form) throw taxFormNotFound(id);
      const counts = await countTaxFormReferences(m, userId, "tax_form_id", id);
      refuseTaxFormDelete(
        counts,
        clearReferences,
        expected,
        taxFormInUse,
        byDelegate,
      );
      await repo.delete({ id, userId });
      return deleteResult(counts, byDelegate);
    });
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
