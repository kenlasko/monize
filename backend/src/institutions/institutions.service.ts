import {
  Injectable,
  NotFoundException,
  ConflictException,
  Logger,
} from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { tr } from "../i18n/translate";
import { Institution } from "./entities/institution.entity";
import {
  Account,
  AccountType,
  AccountSubType,
} from "../accounts/entities/account.entity";
import { CreateInstitutionDto } from "./dto/create-institution.dto";
import { UpdateInstitutionDto } from "./dto/update-institution.dto";
import { FaviconService, FetchedLogo } from "../common/favicon/favicon.service";
import { brandLogoColumns } from "../common/favicon/brand-logo.columns";
import { ActionHistoryService } from "../action-history/action-history.service";
import { withScopedDb } from "../common/db/scoped-db";
import { normalizeWebsite } from "../common/normalize-website";

/**
 * Client-facing institution shape. The cached favicon bytes
 * (logoData/logoContentType) are deliberately omitted -- they are served only
 * through GET /institutions/:id/logo.
 */
export interface InstitutionView {
  id: string;
  userId: string;
  name: string;
  website: string;
  country: string | null;
  hasLogo: boolean;
  logoFetchedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  accountCount: number;
}

@Injectable()
export class InstitutionsService {
  private readonly logger = new Logger(InstitutionsService.name);

  constructor(
    private dataSource: DataSource,
    private logoService: FaviconService,
    private actionHistoryService: ActionHistoryService,
  ) {}

  /**
   * Normalise a user-entered website to an absolute https URL so it works both
   * as a stored link and as input to the favicon resolver.
   */
  /**
   * Shared with securities and payees; see `common/normalize-website`. An
   * institution's website is required, so the empty cases the shared helper
   * reports as null cannot arise here and the return stays a plain string.
   */
  private normalizeWebsite(website: string): string {
    return normalizeWebsite(website) ?? "";
  }

  private toView(
    institution: Institution,
    accountCount: number,
  ): InstitutionView {
    return {
      id: institution.id,
      userId: institution.userId,
      name: institution.name,
      website: institution.website,
      country: institution.country,
      hasLogo: institution.hasLogo,
      logoFetchedAt: institution.logoFetchedAt,
      createdAt: institution.createdAt,
      updatedAt: institution.updatedAt,
      accountCount,
    };
  }

  /**
   * The columns an undo or redo writes back (`INSTITUTION_COLUMNS` in
   * `action-history/institution-undo.ts`). The favicon is never part of it:
   * its bytes would push the entry past the history's size cap.
   */
  private historySnapshot(institution: Institution) {
    return {
      id: institution.id,
      name: institution.name,
      website: institution.website,
      country: institution.country,
    };
  }

  private applyLogo(institution: Institution, logo: FetchedLogo | null): void {
    Object.assign(institution, brandLogoColumns(logo));
  }

  /**
   * Base query that counts a user's accounts treating a linked brokerage/cash
   * investment pair as a single logical account. The cash half is a
   * sub-account of its brokerage partner, so it is excluded from the count and
   * the pair is represented by the brokerage (main) account alone.
   */
  private logicalAccountsQuery(m: EntityManager, userId: string) {
    return m
      .getRepository(Account)
      .createQueryBuilder("account")
      .where("account.user_id = :userId", { userId })
      .andWhere(
        "NOT (account.account_sub_type = :cashSubType AND account.linked_account_id IS NOT NULL)",
        { cashSubType: AccountSubType.INVESTMENT_CASH },
      );
  }

  private async countAccounts(
    userId: string,
    institutionId: string,
  ): Promise<number> {
    return withScopedDb(this.dataSource, (m) =>
      this.logicalAccountsQuery(m, userId)
        .andWhere("account.institution_id = :institutionId", { institutionId })
        .getCount(),
    );
  }

  async create(
    userId: string,
    dto: CreateInstitutionDto,
  ): Promise<InstitutionView> {
    const existing = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Institution).findOne({
        where: { userId, name: dto.name },
      }),
    );
    if (existing) {
      throw new ConflictException(
        tr(
          "errors.institutions.nameConflict",
          `Institution with name "${dto.name}" already exists`,
          { name: dto.name },
        ),
      );
    }

    const website = this.normalizeWebsite(dto.website);

    // Best-effort: never fail creation because the favicon could not be
    // fetched. The HTTP fetch stays outside any transaction so a slow remote
    // host cannot hold a database connection open.
    const logo = await this.logoService.fetchFavicon(website);

    const saved = await withScopedDb(this.dataSource, (m) => {
      const repo = m.getRepository(Institution);
      const institution = repo.create({
        userId,
        name: dto.name,
        website,
        country: dto.country ? dto.country.toUpperCase() : null,
      });
      this.applyLogo(institution, logo);
      return repo.save(institution);
    });

    this.actionHistoryService.record(userId, {
      entityType: "institution",
      entityId: saved.id,
      action: "create",
      afterData: this.historySnapshot(saved),
      description: `Created institution "${saved.name}"`,
      descriptionKey: "createdInstitution",
      descriptionParams: { name: saved.name },
    });

    return this.toView(saved, 0);
  }

  async findAll(userId: string): Promise<InstitutionView[]> {
    return withScopedDb(this.dataSource, async (m) => {
      const institutions = await m.getRepository(Institution).find({
        where: { userId },
        order: { name: "ASC" },
      });

      if (institutions.length === 0) {
        return [];
      }

      const counts = await this.logicalAccountsQuery(m, userId)
        .select("account.institution_id", "institution_id")
        .addSelect("COUNT(*)", "count")
        .andWhere("account.institution_id IS NOT NULL")
        .groupBy("account.institution_id")
        .getRawMany<{ institution_id: string; count: string }>();

      const countMap = new Map<string, number>();
      for (const row of counts) {
        countMap.set(row.institution_id, parseInt(row.count, 10) || 0);
      }

      return institutions.map((institution) =>
        this.toView(institution, countMap.get(institution.id) ?? 0),
      );
    });
  }

  /**
   * Load the institution entity (without the cached logo bytes), scoped to the
   * owner. Throws NotFound if it does not exist or belongs to another user.
   */
  private async getOwnedEntity(
    userId: string,
    id: string,
  ): Promise<Institution> {
    const institution = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Institution).findOne({
        where: { id, userId },
      }),
    );
    if (!institution) {
      throw new NotFoundException(
        tr(
          "errors.institutions.notFound",
          `Institution with ID ${id} not found`,
          { id },
        ),
      );
    }
    return institution;
  }

  async findOne(userId: string, id: string): Promise<InstitutionView> {
    const institution = await this.getOwnedEntity(userId, id);
    const accountCount = await this.countAccounts(userId, id);
    return this.toView(institution, accountCount);
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateInstitutionDto,
  ): Promise<InstitutionView> {
    const institution = await this.getOwnedEntity(userId, id);
    // What the undo puts back. The favicon is not: an edit that changes the
    // website re-fetches it, and the undo clears it (`action-history/institution-undo.ts`).
    const beforeData = this.historySnapshot(institution);

    if (dto.name !== undefined && dto.name !== institution.name) {
      const existing = await withScopedDb(this.dataSource, (m) =>
        m.getRepository(Institution).findOne({
          where: { userId, name: dto.name },
        }),
      );
      if (existing && existing.id !== id) {
        throw new ConflictException(
          tr(
            "errors.institutions.nameConflict",
            `Institution with name "${dto.name}" already exists`,
            { name: dto.name },
          ),
        );
      }
      institution.name = dto.name;
    }

    if (dto.country !== undefined) {
      institution.country = dto.country ? dto.country.toUpperCase() : null;
    }

    // Re-resolve the favicon whenever the website changes. The HTTP fetch
    // happens before the save transaction so it never holds a connection.
    if (dto.website !== undefined) {
      const website = this.normalizeWebsite(dto.website);
      if (website !== institution.website) {
        institution.website = website;
        const logo = await this.logoService.fetchFavicon(website);
        this.applyLogo(institution, logo);
      }
    }

    const saved = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Institution).save(institution),
    );

    this.actionHistoryService.record(userId, {
      entityType: "institution",
      entityId: saved.id,
      action: "update",
      beforeData,
      afterData: this.historySnapshot(saved),
      description: `Updated institution "${saved.name}"`,
      descriptionKey: "updatedInstitution",
      descriptionParams: { name: saved.name },
    });

    const accountCount = await this.countAccounts(userId, id);
    return this.toView(saved, accountCount);
  }

  async remove(userId: string, id: string): Promise<void> {
    // Lock, read the assigned accounts and delete in one transaction: an
    // assignment waits on the lock (its foreign key needs the row), so the
    // accounts the delete unlinks (ON DELETE SET NULL) are exactly the ones
    // recorded, and the undo can link them again.
    const { institution, accountIds } = await withScopedDb(
      this.dataSource,
      async (m) => {
        const locked = await m.getRepository(Institution).findOne({
          where: { id, userId },
          lock: { mode: "pessimistic_write" },
        });
        if (!locked) {
          throw new NotFoundException(
            tr(
              "errors.institutions.notFound",
              `Institution with ID ${id} not found`,
              { id },
            ),
          );
        }
        const assigned = await m.getRepository(Account).find({
          where: { userId, institutionId: id },
          select: { id: true },
        });
        await m.getRepository(Institution).remove(locked);
        return {
          institution: locked,
          accountIds: assigned.map((account) => account.id),
        };
      },
    );

    this.actionHistoryService.record(userId, {
      entityType: "institution",
      entityId: id,
      action: "delete",
      // `remove` clears the entity's id, so the id is the argument's.
      beforeData: { ...this.historySnapshot(institution), id, accountIds },
      description: `Deleted institution "${institution.name}"`,
      descriptionKey: "deletedInstitution",
      descriptionParams: { name: institution.name },
    });
  }

  /**
   * Re-fetch the favicon for the institution's current website.
   */
  async refreshLogo(userId: string, id: string): Promise<InstitutionView> {
    const institution = await this.getOwnedEntity(userId, id);
    const logo = await this.logoService.fetchFavicon(institution.website);
    this.applyLogo(institution, logo);
    const saved = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Institution).save(institution),
    );
    const accountCount = await this.countAccounts(userId, id);
    return this.toView(saved, accountCount);
  }

  /**
   * Load the cached favicon bytes for streaming. Throws NotFound when the
   * institution is missing or has no cached logo.
   */
  async getLogo(userId: string, id: string): Promise<FetchedLogo> {
    const institution = await withScopedDb(this.dataSource, (m) =>
      m
        .getRepository(Institution)
        .createQueryBuilder("institution")
        .addSelect(["institution.logoData", "institution.logoContentType"])
        .where("institution.id = :id", { id })
        .andWhere("institution.user_id = :userId", { userId })
        .getOne(),
    );

    if (!institution) {
      throw new NotFoundException(
        tr(
          "errors.institutions.notFound",
          `Institution with ID ${id} not found`,
          { id },
        ),
      );
    }

    if (!institution.hasLogo || !institution.logoData) {
      throw new NotFoundException(
        tr(
          "errors.institutions.logoNotFound",
          "No logo available for this institution",
        ),
      );
    }

    return {
      data: institution.logoData,
      contentType: institution.logoContentType || "image/png",
    };
  }

  /**
   * List the accounts assigned to an institution.
   */
  async getAccounts(userId: string, id: string): Promise<Account[]> {
    await this.getOwnedEntity(userId, id);
    return withScopedDb(this.dataSource, (m) =>
      m.getRepository(Account).find({
        where: { userId, institutionId: id },
        order: { name: "ASC" },
      }),
    );
  }

  /**
   * Set an account's institution and keep a linked investment pair (cash <->
   * brokerage) in sync, atomically. The two halves represent one real-world
   * account, so the institution always applies to both.
   *
   * @param expectedInstitutionId when provided (unassign), only clears accounts
   *        currently pointing at this institution.
   */
  private async setAccountInstitution(
    userId: string,
    accountId: string,
    institutionId: string | null,
    expectedInstitutionId?: string,
  ): Promise<Account> {
    return withScopedDb(this.dataSource, async (m) => {
      const account = await m.findOne(Account, {
        where: { id: accountId, userId },
      });
      if (!account) {
        throw new NotFoundException(
          tr(
            "errors.institutions.accountNotFound",
            `Account with ID ${accountId} not found`,
            { id: accountId },
          ),
        );
      }

      // Unassign is a no-op unless the account points at this institution.
      if (
        expectedInstitutionId !== undefined &&
        account.institutionId !== expectedInstitutionId
      ) {
        return account;
      }

      account.institutionId = institutionId;
      await m.save(account);

      // Mirror the change onto the linked investment partner.
      if (
        account.linkedAccountId &&
        account.accountType === AccountType.INVESTMENT
      ) {
        const partner = await m.findOne(Account, {
          where: { id: account.linkedAccountId, userId },
        });
        if (partner && partner.institutionId !== institutionId) {
          partner.institutionId = institutionId;
          await m.save(partner);
        }
      }

      return account;
    });
  }

  /**
   * Assign an account (and its linked investment partner) to this institution.
   */
  async assignAccount(
    userId: string,
    id: string,
    accountId: string,
  ): Promise<Account> {
    await this.getOwnedEntity(userId, id);
    return this.setAccountInstitution(userId, accountId, id);
  }

  /**
   * Remove an account (and its linked investment partner) from this institution.
   */
  async unassignAccount(
    userId: string,
    id: string,
    accountId: string,
  ): Promise<Account> {
    await this.getOwnedEntity(userId, id);
    return this.setAccountInstitution(userId, accountId, null, id);
  }
}
