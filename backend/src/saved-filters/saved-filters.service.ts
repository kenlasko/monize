import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DataSource } from "typeorm";
import { isUniqueViolationOf } from "../categories/category-classification";
import { withScopedDb } from "../common/db/scoped-db";
import { tr } from "../i18n/translate";
import { CreateSavedFilterDto } from "./dto/create-saved-filter.dto";
import { UpdateSavedFilterDto } from "./dto/update-saved-filter.dto";
import {
  SAVED_FILTER_NAME_UNIQUE_INDEX,
  SavedFilter,
} from "./entities/saved-filter.entity";
import { savedFilterIdLists } from "./saved-filter-ids";
import {
  MAX_SAVED_FILTERS_PER_SURFACE,
  SavedFilterParams,
  SavedFilterSurface,
} from "./saved-filter.types";

/** A saved filter as every route answers it: never whose it is. */
export type SavedFilterView = Pick<
  SavedFilter,
  "id" | "surface" | "name" | "filters" | "createdAt" | "updatedAt"
>;

/**
 * The filters a person named on one of the pages that has them.
 *
 * Nothing computes from these rows and nothing is refused because of them: a
 * saved filter naming a deleted account, payee, category or tag is left as it
 * is, id and all, so it never shows more than the person asked for. Only a
 * payee merge rewrites one (`repointSavedFilterParams`, INV-PAYEE-003).
 */
@Injectable()
export class SavedFiltersService {
  constructor(private readonly dataSource: DataSource) {}

  async list(
    userId: string,
    surface: SavedFilterSurface,
  ): Promise<SavedFilterView[]> {
    const rows = await withScopedDb(this.dataSource, (m) =>
      m
        .getRepository(SavedFilter)
        .createQueryBuilder("f")
        .where("f.userId = :userId", { userId })
        .andWhere("f.surface = :surface", { surface })
        .orderBy("LOWER(f.name)", "ASC")
        .getMany(),
    );
    return rows.map(toView);
  }

  async create(
    userId: string,
    dto: CreateSavedFilterDto,
  ): Promise<SavedFilterView> {
    const { surface, name, filters } = dto;
    return this.refusingTakenName(name, () =>
      withScopedDb(this.dataSource, async (m) => {
        const repo = m.getRepository(SavedFilter);
        // A soft limit: two saves at once can both read 99 and end at 101. It
        // keeps a list readable and a table bounded; nothing depends on it.
        const count = await repo.count({ where: { userId, surface } });
        if (count >= MAX_SAVED_FILTERS_PER_SURFACE) {
          throw new BadRequestException(
            tr(
              "errors.savedFilters.limitReached",
              `This page already has ${MAX_SAVED_FILTERS_PER_SURFACE} saved filters, the most it can keep. Delete one you no longer use, then save this one.`,
              { max: MAX_SAVED_FILTERS_PER_SURFACE },
            ),
          );
        }
        return toView(
          await repo.save(
            repo.create({
              userId,
              surface,
              name,
              filters: storedParams(filters),
            }),
          ),
        );
      }),
    );
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateSavedFilterDto,
  ): Promise<SavedFilterView> {
    // Neither column can be cleared, so null is the same as left out.
    const name = dto.name ?? undefined;
    const filters = dto.filters ?? undefined;
    if (name === undefined && filters === undefined) {
      throw new BadRequestException(
        tr(
          "errors.savedFilters.nothingToUpdate",
          "Send a name or filters to change a saved filter.",
        ),
      );
    }
    return this.refusingTakenName(name, () =>
      withScopedDb(this.dataSource, async (m) => {
        const repo = m.getRepository(SavedFilter);
        // Locked before it is read, so a rename that overlaps a payee merge
        // keeps the merged filters, and one that overlaps a delete finds no row
        // rather than inserting it again.
        const saved = await repo.findOne({
          where: { id, userId },
          lock: { mode: "pessimistic_write" },
        });
        if (!saved) throw savedFilterNotFound();
        return toView(
          await repo.save(
            repo.create({
              ...saved,
              name: name ?? saved.name,
              filters: filters ? storedParams(filters) : saved.filters,
            }),
          ),
        );
      }),
    );
  }

  async remove(userId: string, id: string): Promise<void> {
    await withScopedDb(this.dataSource, async (m) => {
      const result = await m.getRepository(SavedFilter).delete({ id, userId });
      if (!result.affected) throw savedFilterNotFound();
    });
  }

  /**
   * The unique index decides, not a read before the write, so two requests at
   * once cannot both take one name. Caught outside the transaction, which the
   * violation has already ended.
   */
  private async refusingTakenName<T>(
    name: string | undefined,
    write: () => Promise<T>,
  ): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (!isUniqueViolationOf(error, SAVED_FILTER_NAME_UNIQUE_INDEX)) {
        throw error;
      }
      throw new ConflictException(
        tr(
          "errors.savedFilters.nameTaken",
          `This page already has a saved filter named "${name}". Choose another name.`,
          { name },
        ),
      );
    }
  }
}

/**
 * Every id in the spelling PostgreSQL gives it, so a payee merge, which finds
 * the filters to rewrite by the id's text, finds this one.
 */
const storedParams = (filters: SavedFilterParams): SavedFilterParams =>
  savedFilterIdLists(filters) as SavedFilterParams;

function savedFilterNotFound(): NotFoundException {
  return new NotFoundException(
    tr("errors.savedFilters.notFound", "Saved filter not found"),
  );
}

function toView(row: SavedFilter): SavedFilterView {
  const { id, surface, name, filters, createdAt, updatedAt } = row;
  return { id, surface, name, filters, createdAt, updatedAt };
}
