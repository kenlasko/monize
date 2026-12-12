import { Injectable } from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { CategoryGroup } from "./entities/category-group.entity";
import { CreateCategoryGroupDto } from "./dto/create-category-group.dto";
import { UpdateCategoryGroupDto } from "./dto/update-category-group.dto";
import {
  CATEGORY_GROUP_NAME_UNIQUE_INDEX,
  categoryGroupInReports,
  categoryGroupNameConflict,
  categoryGroupNotFound,
  isUniqueViolationOf,
} from "./category-classification";

/** A group as the list answers it. */
export interface CategoryGroupWithCount {
  id: string;
  name: string;
  description: string | null;
  createdAt: Date;
  /** Categories naming this group as their own (not those inheriting it). */
  categoryCount: number;
  /** Saved custom reports whose category group filter names this group. */
  customReportCount: number;
}

/**
 * The ids a saved custom report's `filters.categoryGroupIds` names, one text
 * row each, for a report aliased `r`; no rows when the key is absent or not
 * an array. The filter has no foreign key, so a group delete finds and
 * scrubs its id here.
 */
const REPORT_GROUP_IDS_SQL = `jsonb_array_elements_text(
    CASE WHEN jsonb_typeof(r.filters->'categoryGroupIds') = 'array'
         THEN r.filters->'categoryGroupIds' ELSE '[]'::jsonb END)`;

/**
 * User-defined category groups (docs/specs/category-tax-groups.md
 * sections 3 decision 2, 5 and 8.2). A group is reference data of its owner;
 * a category names at most one, and one naming none takes its nearest
 * ancestor's (`category-effective.util.ts`). Deleting a group leaves its
 * categories in place: the composite foreign key's `ON DELETE SET NULL
 * (category_group_id)` clears their reference.
 */
@Injectable()
export class CategoryGroupsService {
  constructor(private readonly dataSource: DataSource) {}

  async findAll(userId: string): Promise<CategoryGroupWithCount[]> {
    return withScopedDb(this.dataSource, async (m) => {
      const groups = await m.getRepository(CategoryGroup).find({
        where: { userId },
        order: { name: "ASC" },
      });
      if (groups.length === 0) return [];
      const counts: { id: string; n: number }[] =
        (await m.query(
          `SELECT category_group_id AS id, COUNT(*)::int AS n
             FROM categories
            WHERE user_id = $1 AND category_group_id IS NOT NULL
            GROUP BY category_group_id`,
          [userId],
        )) ?? [];
      const countById = new Map(counts.map((c) => [c.id, Number(c.n)]));
      const reportCounts: { id: string; n: number }[] =
        (await m.query(
          `SELECT lower(g.id) AS id, COUNT(DISTINCT r.id)::int AS n
             FROM custom_reports r
            CROSS JOIN LATERAL ${REPORT_GROUP_IDS_SQL} AS g(id)
            WHERE r.user_id = $1
            GROUP BY lower(g.id)`,
          [userId],
        )) ?? [];
      const reportsById = new Map(reportCounts.map((c) => [c.id, Number(c.n)]));
      return groups.map((g) => ({
        id: g.id,
        name: g.name,
        description: g.description,
        createdAt: g.createdAt,
        categoryCount: countById.get(g.id) ?? 0,
        customReportCount: reportsById.get(g.id.toLowerCase()) ?? 0,
      }));
    });
  }

  async findOne(userId: string, id: string): Promise<CategoryGroup> {
    return withScopedDb(this.dataSource, async (m) => {
      const group = await m
        .getRepository(CategoryGroup)
        .findOne({ where: { id, userId } });
      if (!group) throw categoryGroupNotFound(id);
      return group;
    });
  }

  /**
   * `options.beforeWrite` runs on the write's own manager before anything is
   * read or written, as `CategoriesService.create`'s does: the joint grantee
   * path re-asserts its authority there (INV-DELEGATION-001).
   */
  async create(
    userId: string,
    dto: CreateCategoryGroupDto,
    options?: { beforeWrite?: (m: EntityManager) => Promise<void> },
  ): Promise<CategoryGroup> {
    return withScopedDb(this.dataSource, async (m) => {
      if (options?.beforeWrite) await options.beforeWrite(m);
      await this.assertNameFree(m, userId, dto.name);
      const repo = m.getRepository(CategoryGroup);
      return this.saveMappingConflict(
        m,
        repo.create({
          userId,
          name: dto.name,
          description: dto.description ?? null,
        }),
        dto.name,
      );
    });
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateCategoryGroupDto,
  ): Promise<CategoryGroup> {
    return withScopedDb(this.dataSource, async (m) => {
      const group = await m.getRepository(CategoryGroup).findOne({
        where: { id, userId },
        lock: { mode: "pessimistic_write" },
      });
      if (!group) throw categoryGroupNotFound(id);
      if (dto.name !== undefined && dto.name !== group.name) {
        await this.assertNameFree(m, userId, dto.name, id);
        group.name = dto.name;
      }
      if (dto.description !== undefined) {
        group.description = dto.description ?? null;
      }
      return this.saveMappingConflict(m, group, group.name);
    });
  }

  /**
   * Delete a group. Its categories keep everything else; the foreign key's
   * `ON DELETE SET NULL` clears their group. The group row is locked first:
   * a category write naming it holds `FOR KEY SHARE` on it until its commit,
   * so the count is of every category the delete then clears, and a write
   * after the lock waits and is refused by the foreign key.
   *
   * A saved custom report's `filters.categoryGroupIds` has no foreign key, so
   * the reports naming the group are locked and counted in the same
   * transaction: a delete they would be left dangling by answers 409 with the
   * count unless `clearReferences`, which removes the id from each report's
   * filter (the key goes when nothing is left, so the report reads as
   * unfiltered by group). A report saved with the id after the delete is the
   * case `category-group-scope.ts` tolerates: an unknown id is ignored.
   */
  async remove(
    userId: string,
    id: string,
    clearReferences = false,
  ): Promise<{ categoriesCleared: number; customReportsCleared: number }> {
    return withScopedDb(this.dataSource, async (m) => {
      const repo = m.getRepository(CategoryGroup);
      const group = await repo.findOne({
        where: { id, userId },
        lock: { mode: "pessimistic_write" },
      });
      if (!group) throw categoryGroupNotFound(id);
      const key = id.toLowerCase();
      const reports: { id: string }[] =
        (await m.query(
          `SELECT r.id FROM custom_reports r
            WHERE r.user_id = $1
              AND EXISTS (SELECT 1 FROM ${REPORT_GROUP_IDS_SQL} AS g(id)
                           WHERE lower(g.id) = $2)
            ORDER BY r.id
              FOR UPDATE`,
          [userId, key],
        )) ?? [];
      if (reports.length > 0 && !clearReferences) {
        throw categoryGroupInReports(reports.length);
      }
      const [row] =
        ((await m.query(
          `SELECT COUNT(*)::int AS n FROM categories
            WHERE user_id = $1 AND category_group_id = $2`,
          [userId, id],
        )) as { n: number }[] | undefined) ?? [];
      if (reports.length > 0) {
        await m.query(
          `UPDATE custom_reports r
              SET filters = (r.filters - 'categoryGroupIds') || COALESCE(
                    (SELECT jsonb_build_object(
                              'categoryGroupIds',
                              jsonb_agg(e.value ORDER BY e.ord))
                       FROM jsonb_array_elements(r.filters->'categoryGroupIds')
                            WITH ORDINALITY AS e(value, ord)
                      WHERE lower(e.value #>> '{}') <> $2
                     HAVING COUNT(*) > 0),
                    '{}'::jsonb)
            WHERE r.user_id = $1 AND r.id = ANY($3::uuid[])`,
          [userId, key, reports.map((report) => report.id)],
        );
      }
      await repo.delete({ id, userId });
      return {
        categoriesCleared: Number(row?.n ?? 0),
        customReportsCleared: reports.length,
      };
    });
  }

  private async assertNameFree(
    m: EntityManager,
    userId: string,
    name: string,
    excludeId?: string,
  ): Promise<void> {
    const qb = m
      .getRepository(CategoryGroup)
      .createQueryBuilder("g")
      .where("g.userId = :userId", { userId })
      .andWhere("LOWER(g.name) = LOWER(:name)", { name });
    if (excludeId) qb.andWhere("g.id != :excludeId", { excludeId });
    if (await qb.getOne()) throw categoryGroupNameConflict(name);
  }

  /** Save; a concurrent group of the same name loses on the unique index. */
  private async saveMappingConflict(
    m: EntityManager,
    group: CategoryGroup,
    name: string,
  ): Promise<CategoryGroup> {
    try {
      return await m.getRepository(CategoryGroup).save(group);
    } catch (error) {
      if (isUniqueViolationOf(error, CATEGORY_GROUP_NAME_UNIQUE_INDEX)) {
        throw categoryGroupNameConflict(name);
      }
      throw error;
    }
  }
}
