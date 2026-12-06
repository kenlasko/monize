import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "../accounts/entities/account.entity";
import { Currency } from "../currencies/entities/currency.entity";
import { todayYMD } from "../common/date-utils";
import { preferredCurrency } from "../common/default-currency.util";
import { withScopedDb } from "../common/db/scoped-db";
import { assertCategoryOwned } from "../common/owned-references.util";
import { tr } from "../i18n/translate";
import { UserPreference } from "../users/entities/user-preference.entity";
import {
  UpdateSuperannuationSettingsDto,
  UpsertSuperannuationFundDto,
} from "./dto/superannuation.dto";
import { SuperannuationFund } from "./entities/superannuation-fund.entity";
import { SuperannuationSettings } from "./entities/superannuation-settings.entity";
import {
  assembleSuperannuationSummary,
  roleField,
  SUPER_ROLES,
  SuperannuationSummary,
  SuperCategoryTotal,
  SuperFundInput,
  SuperRoleCategories,
  SuperUncategorisedTransfers,
} from "./superannuation-summary";
import {
  superannuationYear,
  superannuationYearOf,
} from "./superannuation-year";

/**
 * The caps the settings start from before the owner saves their own: the
 * 2026-27 figures. They are a starting point only; the owner keeps the caps
 * current in settings, so nothing here has to change when the law does.
 */
export const DEFAULT_CONCESSIONAL_CAP = 32_500;
export const DEFAULT_NON_CONCESSIONAL_CAP = 130_000;

/** The settings as the page reads them; `saved` is false for the defaults. */
export interface SuperannuationSettingsView extends SuperRoleCategoriesFields {
  concessionalCap: number;
  nonConcessionalCap: number;
  currencyCode: string;
  saved: boolean;
}

type SuperRoleCategoriesFields = {
  [K in (typeof SUPER_ROLES)[number] as `${K}CategoryId`]: string | null;
};

export interface SuperannuationFundView {
  id: string;
  accountId: string;
  accountName: string;
  currencyCode: string;
  isClosed: boolean;
  preservationDate: string | null;
}

/**
 * Australian superannuation (docs/specs/superannuation.md). Every method takes
 * the owner's id first and reads only that owner's rows; the ledger is read,
 * never written.
 */
@Injectable()
export class SuperannuationService {
  constructor(private readonly dataSource: DataSource) {}

  async getSettings(userId: string): Promise<SuperannuationSettingsView> {
    return withScopedDb(this.dataSource, (m) => this.readSettings(m, userId));
  }

  async updateSettings(
    userId: string,
    dto: UpdateSuperannuationSettingsDto,
  ): Promise<SuperannuationSettingsView> {
    return withScopedDb(this.dataSource, async (m) => {
      const chosen = SUPER_ROLES.map((r) => dto[roleField(r)]).filter(
        (id): id is string => !!id,
      );
      // One category marking two kinds would count its rows twice.
      if (new Set(chosen).size !== chosen.length) {
        throw new BadRequestException(
          tr(
            "errors.superannuation.duplicateRoleCategory",
            "Choose a different category for each kind of contribution and deduction",
          ),
        );
      }
      for (const id of chosen) await assertCategoryOwned(m, userId, id);
      const currency = await m
        .getRepository(Currency)
        .findOne({ where: { code: dto.currencyCode } });
      if (!currency) {
        throw new NotFoundException(
          tr(
            "errors.currencies.notFound",
            `Currency "${dto.currencyCode}" not found`,
            { code: dto.currencyCode },
          ),
        );
      }
      const row: Partial<SuperannuationSettings> = {
        userId,
        concessionalCap: dto.concessionalCap,
        nonConcessionalCap: dto.nonConcessionalCap,
        currencyCode: dto.currencyCode,
      };
      for (const role of SUPER_ROLES) {
        row[roleField(role)] = dto[roleField(role)] ?? null;
      }
      // One row per owner, held by the unique index on user_id.
      await m.getRepository(SuperannuationSettings).upsert(row, ["userId"]);
      return this.readSettings(m, userId);
    });
  }

  async listFunds(userId: string): Promise<SuperannuationFundView[]> {
    return withScopedDb(this.dataSource, (m) => this.readFunds(m, userId));
  }

  async upsertFund(
    userId: string,
    accountId: string,
    dto: UpsertSuperannuationFundDto,
  ): Promise<SuperannuationFundView> {
    return withScopedDb(this.dataSource, async (m) => {
      const fundAccountId = await this.resolveFundAccountId(
        m,
        userId,
        accountId,
      );
      // One fund per account, held by the unique index on account_id.
      await m.getRepository(SuperannuationFund).upsert(
        {
          userId,
          accountId: fundAccountId,
          preservationDate: dto.preservationDate ?? null,
        },
        ["accountId"],
      );
      const funds = await this.readFunds(m, userId);
      return funds.find((f) => f.accountId === fundAccountId)!;
    });
  }

  async removeFund(userId: string, accountId: string): Promise<void> {
    await withScopedDb(this.dataSource, async (m) => {
      const fundAccountId = await this.resolveFundAccountId(
        m,
        userId,
        accountId,
      );
      await m
        .getRepository(SuperannuationFund)
        .delete({ userId, accountId: fundAccountId });
    });
  }

  async summary(
    userId: string,
    financialYear?: number,
  ): Promise<SuperannuationSummary> {
    const today = todayYMD();
    const year = superannuationYear(
      financialYear ?? superannuationYearOf(today),
    );
    return withScopedDb(this.dataSource, async (m) => {
      const settings = await this.readSettings(m, userId);
      const funds = await this.readFunds(m, userId);
      const roles = Object.fromEntries(
        SUPER_ROLES.map((r) => [r, settings[roleField(r)]]),
      ) as SuperRoleCategories;
      const categoryIds = SUPER_ROLES.map((r) => roles[r]).filter(
        (id): id is string => !!id,
      );
      const categoryTotals =
        funds.length === 0 || categoryIds.length === 0
          ? []
          : await this.queryCategoryTotals(
              m,
              userId,
              year.startDate,
              year.endDate,
              categoryIds,
            );
      const uncategorisedTransfers =
        funds.length === 0
          ? []
          : await this.queryUncategorisedTransfers(
              m,
              userId,
              year.startDate,
              year.endDate,
            );
      const fundInputs: SuperFundInput[] = funds.map((f) => ({
        fundId: f.id,
        accountId: f.accountId,
        accountName: f.accountName,
        currencyCode: f.currencyCode,
        preservationDate: f.preservationDate,
      }));
      return assembleSuperannuationSummary({
        year,
        today,
        currencyCode: settings.currencyCode,
        concessionalCap: settings.concessionalCap,
        nonConcessionalCap: settings.nonConcessionalCap,
        roles,
        funds: fundInputs,
        categoryTotals,
        uncategorisedTransfers,
      });
    });
  }

  private async readSettings(
    m: EntityManager,
    userId: string,
  ): Promise<SuperannuationSettingsView> {
    const row = await m
      .getRepository(SuperannuationSettings)
      .findOne({ where: { userId } });
    const roleFields = Object.fromEntries(
      SUPER_ROLES.map((r) => [roleField(r), row?.[roleField(r)] ?? null]),
    ) as SuperRoleCategoriesFields;
    if (row) {
      return {
        concessionalCap: Number(row.concessionalCap),
        nonConcessionalCap: Number(row.nonConcessionalCap),
        currencyCode: row.currencyCode,
        ...roleFields,
        saved: true,
      };
    }
    const pref = await m
      .getRepository(UserPreference)
      .findOne({ where: { userId } });
    return {
      concessionalCap: DEFAULT_CONCESSIONAL_CAP,
      nonConcessionalCap: DEFAULT_NON_CONCESSIONAL_CAP,
      currencyCode: preferredCurrency(pref),
      ...roleFields,
      saved: false,
    };
  }

  private async readFunds(
    m: EntityManager,
    userId: string,
  ): Promise<SuperannuationFundView[]> {
    const rows: {
      id: string;
      account_id: string;
      name: string;
      currency_code: string;
      is_closed: boolean;
      preservation_date: string | null;
    }[] = await m.query(
      `SELECT f.id, f.account_id, a.name, a.currency_code, a.is_closed,
              TO_CHAR(f.preservation_date, 'YYYY-MM-DD') AS preservation_date
         FROM superannuation_funds f
         JOIN accounts a ON a.id = f.account_id
        WHERE f.user_id = $1
        ORDER BY a.name, f.id`,
      [userId],
    );
    return rows.map((r) => ({
      id: r.id,
      accountId: r.account_id,
      accountName: r.name,
      currencyCode: r.currency_code,
      isClosed: r.is_closed === true,
      preservationDate: r.preservation_date,
    }));
  }

  /**
   * The account a fund is keyed by: the brokerage half of a pair (a cash id
   * is moved to its partner, so the two halves are one fund), or a standalone
   * investment account. Anything else is refused.
   */
  private async resolveFundAccountId(
    m: EntityManager,
    userId: string,
    accountId: string,
  ): Promise<string> {
    const account = await m
      .getRepository(Account)
      .findOne({ where: { id: accountId, userId } });
    if (!account) {
      throw new NotFoundException(
        tr(
          "errors.accounts.accountWithIdNotFound",
          `Account with ID ${accountId} not found`,
          { id: accountId },
        ),
      );
    }
    if (account.accountType !== AccountType.INVESTMENT) {
      throw new BadRequestException(
        tr(
          "errors.superannuation.notInvestmentAccount",
          "Only an investment account can be a superannuation fund",
        ),
      );
    }
    if (
      account.accountSubType === AccountSubType.INVESTMENT_CASH &&
      account.linkedAccountId
    ) {
      return account.linkedAccountId;
    }
    return account.id;
  }

  /**
   * Each fund's signed sum, per role category, of the year's rows in either
   * half of the fund: a whole row carrying the category, or a split line of
   * one. VOID rows moved nothing and are left out.
   */
  private async queryCategoryTotals(
    m: EntityManager,
    userId: string,
    startDate: string,
    endDate: string,
    categoryIds: string[],
  ): Promise<SuperCategoryTotal[]> {
    const rows: { fund_id: string; category_id: string; amount: string }[] =
      await m.query(
        `WITH ${FUND_ACCOUNTS_CTE},
         lines AS (
           SELECT fa.fund_id, t.category_id, t.amount
             FROM transactions t
             JOIN fund_accounts fa ON fa.account_id = t.account_id
            WHERE t.user_id = $1
              AND t.is_split IS NOT TRUE
              AND t.parent_transaction_id IS NULL
              AND t.category_id = ANY($4::uuid[])
              AND t.transaction_date BETWEEN $2 AND $3
              AND (t.status IS NULL OR t.status <> 'VOID')
           UNION ALL
           SELECT fa.fund_id, ts.category_id, ts.amount
             FROM transaction_splits ts
             JOIN transactions t ON t.id = ts.transaction_id
             JOIN fund_accounts fa ON fa.account_id = t.account_id
            WHERE t.user_id = $1
              AND t.is_split = true
              AND ts.kind = 'category'
              AND ts.category_id = ANY($4::uuid[])
              AND t.transaction_date BETWEEN $2 AND $3
              AND (t.status IS NULL OR t.status <> 'VOID')
         )
         SELECT fund_id, category_id, SUM(amount)::text AS amount
           FROM lines
          GROUP BY fund_id, category_id`,
        [userId, startDate, endDate, categoryIds],
      );
    return rows.map((r) => ({
      fundId: r.fund_id,
      categoryId: r.category_id,
      amount: Number(r.amount),
    }));
  }

  /**
   * Money transferred into a fund from an account outside every fund, with
   * no category. A transfer between two halves of a fund, or a rollover from
   * another fund, is not a contribution and is left out.
   */
  private async queryUncategorisedTransfers(
    m: EntityManager,
    userId: string,
    startDate: string,
    endDate: string,
  ): Promise<SuperUncategorisedTransfers[]> {
    const rows: { fund_id: string; count: number; amount: string }[] =
      await m.query(
        `WITH ${FUND_ACCOUNTS_CTE}
         SELECT fa.fund_id, COUNT(*)::int AS count, SUM(t.amount)::text AS amount
           FROM transactions t
           JOIN fund_accounts fa ON fa.account_id = t.account_id
           LEFT JOIN transactions other ON other.id = t.linked_transaction_id
          WHERE t.user_id = $1
            AND t.is_transfer = true
            AND t.is_split IS NOT TRUE
            AND t.category_id IS NULL
            AND t.amount > 0
            AND t.transaction_date BETWEEN $2 AND $3
            AND (t.status IS NULL OR t.status <> 'VOID')
            AND (other.account_id IS NULL
                 OR other.account_id NOT IN (SELECT account_id FROM fund_accounts))
          GROUP BY fa.fund_id`,
        [userId, startDate, endDate],
      );
    return rows.map((r) => ({
      fundId: r.fund_id,
      count: Number(r.count),
      amount: Number(r.amount),
    }));
  }
}

/** Every account of every fund of `$1`: the keyed account and its linked half. */
const FUND_ACCOUNTS_CTE = `fund_accounts AS (
  SELECT f.id AS fund_id, a.id AS account_id
    FROM superannuation_funds f
    JOIN accounts a ON a.id = f.account_id
   WHERE f.user_id = $1
  UNION
  SELECT f.id, a.linked_account_id
    FROM superannuation_funds f
    JOIN accounts a ON a.id = f.account_id
   WHERE f.user_id = $1 AND a.linked_account_id IS NOT NULL
)`;
