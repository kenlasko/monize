import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DataSource } from "typeorm";
import { isUniqueViolationOf } from "../categories/category-classification";
import { withScopedDb } from "../common/db/scoped-db";
import { tr } from "../i18n/translate";
import {
  SECURITY_SPLIT_UNIQUE,
  SecuritySplit,
  SecuritySplitSource,
} from "./entities/security-split.entity";
import { CreateSecuritySplitDto } from "./dto/create-security-split.dto";
import { UpdateSecuritySplitDto } from "./dto/update-security-split.dto";
import { SecuritiesService } from "./securities.service";

/**
 * The split history of a security (`docs/specs/security-split-history.md`).
 *
 * A record only: nothing here reads or writes a holding, a transaction or a
 * price (SSH-1, held by `security-splits.guard.spec.ts`). Every method takes
 * the security through `SecuritiesService.findOne` first, which refuses another
 * user's.
 */
@Injectable()
export class SecuritySplitsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly securitiesService: SecuritiesService,
  ) {}

  async findAll(userId: string, securityId: string): Promise<SecuritySplit[]> {
    await this.securitiesService.findOne(userId, securityId);
    return withScopedDb(this.dataSource, (m) =>
      m.getRepository(SecuritySplit).find({
        where: { userId, securityId },
        order: { splitDate: "DESC" },
      }),
    );
  }

  async create(
    userId: string,
    securityId: string,
    dto: CreateSecuritySplitDto,
  ): Promise<SecuritySplit> {
    await this.securitiesService.findOne(userId, securityId);
    return this.refusingSecondOnDate(() =>
      withScopedDb(this.dataSource, (m) => {
        const repo = m.getRepository(SecuritySplit);
        return repo.save(
          repo.create({
            userId,
            securityId,
            splitDate: dto.splitDate,
            newShares: dto.newShares,
            oldShares: dto.oldShares,
            source: SecuritySplitSource.MANUAL,
          }),
        );
      }),
    );
  }

  async update(
    userId: string,
    securityId: string,
    splitId: string,
    dto: UpdateSecuritySplitDto,
  ): Promise<SecuritySplit> {
    await this.securitiesService.findOne(userId, securityId);
    return this.refusingSecondOnDate(() =>
      withScopedDb(this.dataSource, async (m) => {
        const repo = m.getRepository(SecuritySplit);
        // Locked: `save` writes every column, so without it an edit that
        // overlaps a delete would insert the entry again, and one that
        // overlaps another edit would put its columns back.
        const split = await repo.findOne({
          where: { id: splitId, userId, securityId },
          lock: { mode: "pessimistic_write" },
        });
        if (!split) throw this.notFound();

        // `??`: no column is clearable, so null leaves a field as it is.
        const next = {
          splitDate: dto.splitDate ?? split.splitDate,
          newShares: dto.newShares ?? split.newShares,
          oldShares: dto.oldShares ?? split.oldShares,
        };
        // The form resends every field, so a change is a different value. The
        // figures are then no longer the file's (SSH-4).
        const changed =
          next.splitDate !== split.splitDate ||
          next.newShares !== split.newShares ||
          next.oldShares !== split.oldShares;
        if (!changed) return split;

        return repo.save(
          repo.create({
            ...split,
            ...next,
            source: SecuritySplitSource.MANUAL,
          }),
        );
      }),
    );
  }

  async remove(
    userId: string,
    securityId: string,
    splitId: string,
  ): Promise<void> {
    await this.securitiesService.findOne(userId, securityId);
    await withScopedDb(this.dataSource, async (m) => {
      const result = await m
        .getRepository(SecuritySplit)
        .delete({ id: splitId, userId, securityId });
      if (!result.affected) throw this.notFound();
    });
  }

  /**
   * The unique constraint decides, not a read before the write, so two requests
   * at once cannot both store an entry for one date.
   */
  private async refusingSecondOnDate<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (!isUniqueViolationOf(error, SECURITY_SPLIT_UNIQUE)) throw error;
      throw new ConflictException(
        tr(
          "errors.securities.splitDateTaken",
          "The split history already has a split on this date. Edit that one instead.",
        ),
      );
    }
  }

  private notFound(): NotFoundException {
    return new NotFoundException(
      tr("errors.securities.splitNotFound", "Split not found"),
    );
  }
}
