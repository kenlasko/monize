import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { tr } from "../i18n/translate";
import { DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { preferredCurrency } from "../common/default-currency.util";
import {
  InvestmentReport,
  InvestmentReportConfig,
  InvestmentGroupBy,
  InvestmentSortDirection,
} from "./entities/investment-report.entity";
import { CreateInvestmentReportDto } from "./dto/create-investment-report.dto";
import { UpdateInvestmentReportDto } from "./dto/update-investment-report.dto";
import {
  ExecuteInvestmentReportDto,
  InvestmentReportResult,
  InvestmentReportRow,
  InvestmentReportGroup,
  InvestmentCellValue,
} from "./dto/execute-investment-report.dto";
import {
  InvestmentReportDataService,
  ComputedHolding,
} from "./investment-report-data.service";
import { AccountSubType } from "../accounts/entities/account.entity";
import { loadValuedInvestmentAccounts } from "../securities/investment-scope.util";
import { UserPreference } from "../users/entities/user-preference.entity";
import { ActionHistoryService } from "../action-history/action-history.service";
import { ALWAYS_INCLUDED_COLUMN } from "./investment-report-columns";
import { buildInvestmentPivot } from "./investment-report-pivot";
import { reportPlacesOf } from "../common/report-figure";

@Injectable()
export class InvestmentReportsService {
  constructor(
    private dataSource: DataSource,
    private dataService: InvestmentReportDataService,
    private actionHistoryService: ActionHistoryService,
  ) {}

  async create(
    userId: string,
    dto: CreateInvestmentReportDto,
  ): Promise<InvestmentReport> {
    const config = this.buildConfig(dto.config);
    const saved = await withScopedDb(this.dataSource, (m) => {
      const repo = m.getRepository(InvestmentReport);
      const report = repo.create({
        name: dto.name,
        description: dto.description ?? null,
        icon: dto.icon ?? null,
        backgroundColor: dto.backgroundColor ?? null,
        groupBy: dto.groupBy ?? InvestmentGroupBy.NONE,
        config,
        isFavourite: dto.isFavourite ?? false,
        sortOrder: dto.sortOrder ?? 0,
        userId,
      });
      return repo.save(report);
    });

    this.actionHistoryService.record(userId, {
      entityType: "investment_report",
      entityId: saved.id,
      action: "create",
      afterData: { ...saved },
      description: `Created investment report "${saved.name}"`,
      descriptionKey: "createdInvestmentReport",
      descriptionParams: { name: saved.name },
    });

    return saved;
  }

  async findAll(userId: string): Promise<InvestmentReport[]> {
    return withScopedDb(this.dataSource, (m) =>
      m.getRepository(InvestmentReport).find({
        where: { userId },
        order: { sortOrder: "ASC", createdAt: "DESC" },
      }),
    );
  }

  async findOne(userId: string, id: string): Promise<InvestmentReport> {
    const report = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(InvestmentReport).findOne({
        where: { id, userId },
      }),
    );
    if (!report) {
      throw new NotFoundException(
        tr(
          "errors.reports.investmentNotFound",
          `Investment report with ID ${id} not found`,
          { id },
        ),
      );
    }
    return report;
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateInvestmentReportDto,
  ): Promise<InvestmentReport> {
    const report = await this.findOne(userId, id);
    const beforeData = { ...report };

    if (dto.name !== undefined) report.name = dto.name;
    if (dto.description !== undefined)
      report.description = dto.description ?? null;
    if (dto.icon !== undefined) report.icon = dto.icon ?? null;
    if (dto.backgroundColor !== undefined)
      report.backgroundColor = dto.backgroundColor ?? null;
    if (dto.groupBy !== undefined) report.groupBy = dto.groupBy;
    if (dto.isFavourite !== undefined) report.isFavourite = dto.isFavourite;
    if (dto.sortOrder !== undefined) report.sortOrder = dto.sortOrder;
    if (dto.config !== undefined) {
      report.config = this.buildConfig(dto.config, report.config);
    }

    const saved = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(InvestmentReport).save(report),
    );

    this.actionHistoryService.record(userId, {
      entityType: "investment_report",
      entityId: id,
      action: "update",
      beforeData,
      afterData: { ...saved },
      description: `Updated investment report "${saved.name}"`,
      descriptionKey: "updatedInvestmentReport",
      descriptionParams: { name: saved.name },
    });

    return saved;
  }

  async remove(userId: string, id: string): Promise<void> {
    const report = await this.findOne(userId, id);
    const beforeData = { ...report };
    await withScopedDb(this.dataSource, (m) =>
      m.getRepository(InvestmentReport).remove(report),
    );

    this.actionHistoryService.record(userId, {
      entityType: "investment_report",
      entityId: beforeData.id,
      action: "delete",
      beforeData,
      description: `Deleted investment report "${beforeData.name}"`,
      descriptionKey: "deletedInvestmentReport",
      descriptionParams: { name: beforeData.name },
    });
  }

  async execute(
    userId: string,
    id: string,
    overrides?: ExecuteInvestmentReportDto,
  ): Promise<InvestmentReportResult> {
    const report = await this.findOne(userId, id);
    // A request-level account override (from the report viewer) takes
    // precedence over the saved config; an empty array means "all accounts".
    const accountIds = await this.resolveAccountIds(
      userId,
      overrides?.accountIds ?? report.config.accountIds ?? [],
    );

    const asOfDate =
      overrides?.asOfDate ||
      report.config.asOfDate ||
      (await this.dataService.getLatestMarketDay(userId, accountIds));

    const pref = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(UserPreference).findOne({ where: { userId } }),
    );
    const baseCurrency = preferredCurrency(pref);

    // Combining duplicate securities across accounts is available everywhere
    // except when rows are already keyed by account.
    const groupsAcross =
      report.groupBy === InvestmentGroupBy.SYMBOL ||
      report.groupBy === InvestmentGroupBy.CURRENCY;
    const pivotLayout = report.config.pivot ?? null;
    // A pivot reads each account's holding of a security as its own, so the
    // account axis and the security axis both have something to say.
    const mergeAccounts =
      !pivotLayout &&
      report.groupBy !== InvestmentGroupBy.ACCOUNT &&
      report.config.mergeAccounts === true;

    const {
      rows: holdings,
      fxComplete,
      missingPairs,
      pricesComplete,
      unpricedSymbols,
    } = await this.dataService.computeHoldings(
      userId,
      accountIds,
      asOfDate,
      baseCurrency,
      mergeAccounts,
    );

    let columns = [...report.config.columns];
    // When securities from multiple accounts are listed separately, lead with
    // the account column so the user can tell the holdings apart.
    if (groupsAcross && !mergeAccounts) {
      columns = ["account", ...columns.filter((c) => c !== "account")];
    }
    const groups = this.buildGroups(
      holdings,
      report.groupBy,
      columns,
      report.config,
    );

    const rowCount = groups.reduce((sum, g) => sum + g.rows.length, 0);

    return {
      reportId: report.id,
      name: report.name,
      asOfDate,
      baseCurrency,
      groupBy: report.groupBy,
      columns,
      groups,
      rowCount,
      // The conversion gap travels to the consumer, not only to the log: a
      // pair the rate door refused blanks every row's % of portfolio, and a
      // reader who is not told that reads the blanks as zero.
      fxComplete,
      missingPairs,
      // A missing price withholds the same denominator as a missing rate and
      // is a different repair, so it travels as its own cause rather than
      // borrowing `fxComplete`.
      pricesComplete,
      unpricedSymbols,
      ...(pivotLayout
        ? {
            pivot: {
              ...buildInvestmentPivot(
                holdings,
                pivotLayout,
                await reportPlacesOf(this.dataSource, baseCurrency),
              ),
              measure: pivotLayout.measure,
            },
          }
        : {}),
    };
  }

  // ---------------------------------------------------------------------------

  private buildConfig(
    dto: CreateInvestmentReportDto["config"],
    existing?: InvestmentReportConfig,
  ): InvestmentReportConfig {
    // On update, an absent field (undefined) keeps the existing value; an
    // explicit null clears it. Using `??` would conflate the two and silently
    // reset accountIds/sortColumn/asOfDate whenever a partial config is sent.
    const pivot =
      dto.pivot !== undefined ? dto.pivot : (existing?.pivot ?? null);
    if (pivot && pivot.rows.field === pivot.columns.field) {
      throw new BadRequestException(
        tr(
          "errors.reports.pivotSameField",
          "A pivot table's rows and columns must be grouped by different fields",
        ),
      );
    }
    return {
      columns: dto.columns ?? existing?.columns ?? [],
      accountIds:
        dto.accountIds !== undefined
          ? dto.accountIds
          : (existing?.accountIds ?? []),
      sortColumn:
        dto.sortColumn !== undefined
          ? dto.sortColumn
          : (existing?.sortColumn ?? null),
      sortDirection:
        dto.sortDirection !== undefined
          ? dto.sortDirection
          : (existing?.sortDirection ?? InvestmentSortDirection.ASC),
      asOfDate:
        dto.asOfDate !== undefined
          ? dto.asOfDate
          : (existing?.asOfDate ?? null),
      mergeAccounts: dto.mergeAccounts ?? existing?.mergeAccounts ?? false,
      // Absent while there is no pivot, so a list report stores as before.
      ...(pivot ? { pivot } : {}),
    };
  }

  /**
   * Restrict the requested account IDs to the user's holdings accounts
   * (brokerage + standalone, excluding cash siblings) the portfolio's own
   * totals cover: the open ones and a closed one still holding something. An
   * empty request means "all holdings accounts".
   */
  private async resolveAccountIds(
    userId: string,
    requested: string[],
  ): Promise<string[]> {
    const accounts = await withScopedDb(this.dataSource, (m) =>
      loadValuedInvestmentAccounts(m, userId),
    );
    const holdingsIds = accounts
      .filter(
        (a) =>
          a.accountSubType === AccountSubType.INVESTMENT_BROKERAGE ||
          a.accountSubType === null ||
          a.accountSubType === undefined,
      )
      .map((a) => a.id);
    if (requested.length === 0) return holdingsIds;
    const allowed = new Set(holdingsIds);
    return requested.filter((id) => allowed.has(id));
  }

  private buildGroups(
    holdings: ComputedHolding[],
    groupBy: InvestmentGroupBy,
    columns: string[],
    config: InvestmentReportConfig,
  ): InvestmentReportGroup[] {
    const buckets = new Map<
      string,
      { label: string; holdings: ComputedHolding[] }
    >();

    for (const h of holdings) {
      const { key, label } = this.groupKey(h, groupBy);
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { label, holdings: [] };
        buckets.set(key, bucket);
      }
      bucket.holdings.push(h);
    }

    const groups: InvestmentReportGroup[] = [];
    for (const [key, bucket] of buckets) {
      const sorted = this.sortHoldings(
        bucket.holdings,
        config.sortColumn,
        config.sortDirection,
      );
      const rows: InvestmentReportRow[] = sorted.map((h) => ({
        id: `${h.accountId}:${h.securityId}`,
        currency: h.currencyCode,
        baseExchangeRate: h.exchangeRate,
        values: this.pickColumns(h.values, columns),
      }));
      groups.push({ key, label: bucket.label, rows });
    }

    // Order groups alphabetically by label (single group when NONE).
    groups.sort((a, b) => a.label.localeCompare(b.label));
    return groups;
  }

  private groupKey(
    h: ComputedHolding,
    groupBy: InvestmentGroupBy,
  ): { key: string; label: string } {
    switch (groupBy) {
      case InvestmentGroupBy.ACCOUNT:
        return { key: h.accountId, label: h.accountName };
      case InvestmentGroupBy.SYMBOL:
        return { key: h.securityId, label: h.symbol };
      case InvestmentGroupBy.CURRENCY:
        return { key: h.currencyCode, label: h.currencyCode };
      default:
        return { key: "all", label: "" };
    }
  }

  private pickColumns(
    values: Record<string, InvestmentCellValue>,
    columns: string[],
  ): Record<string, InvestmentCellValue> {
    const picked: Record<string, InvestmentCellValue> = {};
    for (const col of columns) {
      picked[col] = values[col] ?? null;
    }
    return picked;
  }

  private sortHoldings(
    holdings: ComputedHolding[],
    sortColumn: string | null,
    direction: InvestmentSortDirection,
  ): ComputedHolding[] {
    const column = sortColumn ?? ALWAYS_INCLUDED_COLUMN;
    const sign = direction === InvestmentSortDirection.DESC ? -1 : 1;
    return [...holdings].sort((a, b) => {
      const av = a.values[column];
      const bv = b.values[column];
      // Nulls always sort last, independent of the chosen direction.
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return sign * compareNonNull(av, bv);
    });
  }
}

/** Compare two non-null cell values (numbers numerically, otherwise as text). */
function compareNonNull(
  a: Exclude<InvestmentCellValue, null>,
  b: Exclude<InvestmentCellValue, null>,
): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}
