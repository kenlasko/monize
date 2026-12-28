import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from "@nestjs/common";
import {
  budgetPayPeriodsPerYear,
  linePlanOverWindow,
} from "../budgets/budget-month-plan.util";
import { budgetCategoryOwners } from "../budgets/budget-category-rollup.util";
import { foldOwnedCategoryRows } from "./budget-variance-rollup";
import { categoryTypeOfOrUndefined } from "../categories/category-type.util";
import { tr } from "../i18n/translate";
import { localDateForColumn, todayYMD } from "../common/date-utils";
import { Brackets, DataSource, EntityManager, In, Repository } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import {
  brokerageExclusionForEntity,
  investmentLinkedTransactionExclusion,
  ordinarySplitLines,
} from "../common/investment-filter.util";
import {
  investmentCategoryPostingsSql,
  postingFilterSql,
} from "../common/investment-category-postings";
import {
  applyParsedSearch,
  applyTransactionSearch,
  resolveTransactionSearch,
  searchNarrows,
} from "../transactions/apply-transaction-search";
import { uncategorizedSql } from "../transactions/transaction-search.util";
import { ParsedSearch } from "../transactions/transaction-search-query.util";
import {
  createNetCells,
  isSignedMoney,
  netLinesOf,
  shareDenominator,
  type NetCells,
  type NetGroup,
  type NetLine,
} from "./report-net-cells";
import {
  convertAtTransferAmounts,
  transferCounterpartOf,
} from "./transfer-counterpart";
import {
  CustomReport,
  TimeframeType,
  GroupByType,
  MetricType,
  DirectionFilter,
  ReportConfig,
  ReportCategoryType,
  ReportFilters,
  TableColumn,
  SortDirection,
  TransferMeasure,
  FilterGroup,
  FilterCondition,
  PivotField,
  ReportViewType,
} from "./entities/custom-report.entity";
import {
  isFinishedTagPattern,
  isUnfinishedTagPattern,
  resolveTagPatternIds,
} from "./tag-pattern-filter";
import { readCategoryCondition } from "./category-condition";
import { aggregationConfig, resolveReportConfig } from "./report-config";
import { realizedSaleScope, type PivotSale } from "./report-realized-sales";
import {
  realizedGapsOf,
  realizedSaleOf,
} from "../built-in-reports/income-realized-result";
import { InvestmentTransactionsService } from "../securities/investment-transactions.service";
import { Account } from "../accounts/entities/account.entity";
import { buildPivot, validatePivotLayout } from "./report-pivot";
import { reconcilePivot, reconcileTagKeyOf } from "./report-pivot-reconcile";
import { filtersByTag, loadAllLineTags } from "./report-pivot-tags";
import {
  CategoryGroupFilter,
  CategoryGroupScope,
  categoryGroupFilterOf,
  categoryGroupScope,
  loadCategoryGroupScope,
  NO_CATEGORY_GROUP,
  NO_CATEGORY_GROUP_LABEL,
} from "./category-group-scope";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { Category } from "../categories/entities/category.entity";
import { Payee } from "../payees/entities/payee.entity";
import { Tag } from "../tags/entities/tag.entity";
import { CreateCustomReportDto } from "./dto/create-custom-report.dto";
import { UpdateCustomReportDto } from "./dto/update-custom-report.dto";
import {
  AggregatedDataPoint,
  ExecuteReportDto,
  ReportResult,
  ReportSummary,
} from "./dto/execute-report.dto";
import {
  conversionFigure,
  conversionFigureOrNull,
} from "../common/report-figure";
import { FxConversion } from "../common/fx-conversion";
import { FxAggregate, shareOf } from "../common/fx-aggregate";
import {
  mergedSum,
  metricValue,
  ReportRow,
  sumOf,
  summarizeRows,
} from "./report-rows";
import {
  ConversionGaps,
  ReportCurrencyService,
  transactionRateBasis,
} from "../built-in-reports/report-currency.service";
import { transferPayeeLabel } from "../transactions/transfer-payee-label.util";
import { applyRegisterOrder } from "../transactions/register-order";
import { BudgetsService } from "../budgets/budgets.service";
import { Budget, BudgetType } from "../budgets/entities/budget.entity";
import {
  queryCategorySpending,
  resolveBudgetIncome,
  resolveBudgetIncomeCompleteness,
  resolveBudgetLineBudgeted,
} from "../budgets/budget-spending.util";
import { ActionHistoryService } from "../action-history/action-history.service";
import {
  subDays,
  subMonths,
  subYears,
  startOfYear,
  endOfYear,
  startOfMonth,
  endOfMonth,
  startOfWeek,
  startOfDay,
  format,
  parseISO,
} from "date-fns";

/** A transfer leg: a whole one, or a split's transfer line (INV-REPORT-006). */
const TRANSFER_LEG_SQL =
  "(transaction.isTransfer = true OR splits.transferAccountId IS NOT NULL)";

/** Rows one execution reads; past it the report is truncated, never complete. */
const REPORT_ROW_LIMIT = 50000;

/**
 * The transaction column that names a grouping's dimension. A grouped row
 * holds that name in its label and leaves the column's own field empty, so a
 * sort by the column is a sort by the label (issue #3125).
 */
const GROUPED_LABEL_COLUMN: Partial<Record<GroupByType, TableColumn>> = {
  [GroupByType.TAG]: TableColumn.TAG,
  [GroupByType.CATEGORY]: TableColumn.CATEGORY,
  [GroupByType.PAYEE]: TableColumn.PAYEE,
};

/**
 * The one conversion door of a single report execution: the reporting currency
 * and the rate history the rows need are resolved once, and every row is
 * converted through {@link RowConverter.convert} at its own rate, or the market
 * rate on its own date (issue #2106), which records a row it cannot convert
 * instead of letting it join a sum in its own units (INV-FX-001). A transfer
 * leg whose other side posted in the reporting currency converts at the two
 * amounts the transfer moved (`transfer-counterpart.ts`, discussion #2139).
 */
interface RowConverter {
  readonly currency: string;
  /**
   * The places every money figure of the report leaves at, the reporting
   * currency's own (`ReportCurrencyService.getReportPlaces`): each is rounded
   * once there (docs/specs/report-rounding-and-aggregation.md section 6).
   */
  readonly places: number;
  readonly gaps: ConversionGaps;
  readonly budgetIncomeMissingRatePairs: Set<string>;
  /**
   * The provisional transfer legs (`amountIsProvisional`) whose converted
   * amounts are inside the report's figures, by id: a row with no rate is in
   * none of them, so it is not here (design section 8).
   */
  readonly provisionalRows: Set<string>;
  /**
   * `amount` of `row`, or of its `split` line when given, in the reporting
   * currency; `null` when it has no rate into it on its date.
   */
  convert(
    amount: number,
    row: Transaction,
    split?: TransactionSplit,
  ): FxConversion | null;
  /** Called once per posting, before any tag fan-out. */
  convertLine(line: NetLine, row: Transaction): FxConversion | null;
  population?: NetCells;
  onGroupExclusion?: (currency: string, unit: string) => void;
}

/**
 * The window as a fraction of calendar months: for each month it touches, the
 * days inside the window over that month's days (1-10 of a 30-day month is
 * 1/3). A rounded month count compared ten days of actuals to a full month's
 * budget and 45 days to one month.
 */
export function windowMonthFraction(
  startDate: string,
  endDate: string,
): number {
  const [startYear, startMonth, startDay] = startDate.split("-").map(Number);
  const [endYear, endMonth, endDay] = endDate.split("-").map(Number);
  let fraction = 0;
  for (
    let year = startYear, month = startMonth;
    year < endYear || (year === endYear && month <= endMonth);
    month === 12 ? ((month = 1), year++) : month++
  ) {
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const first = year === startYear && month === startMonth ? startDay : 1;
    const last = year === endYear && month === endMonth ? endDay : daysInMonth;
    fraction += (last - first + 1) / daysInMonth;
  }
  return fraction;
}

/** Rows by their figure, largest first (every grouped row has one). */
function byValueDescending(rows: ReportRow[]): ReportRow[] {
  return rows.sort((a, b) => (b.point.value ?? 0) - (a.point.value ?? 0));
}

@Injectable()
export class ReportsService {
  constructor(
    private dataSource: DataSource,
    private budgetsService: BudgetsService,
    private actionHistoryService: ActionHistoryService,
    private currencyService: ReportCurrencyService,
    private investmentTransactions: InvestmentTransactionsService,
  ) {}

  private async createConverter(
    userId: string,
    transactions: readonly Transaction[],
    config: ReportConfig,
    groupBy: GroupByType,
  ): Promise<RowConverter> {
    const currency = await this.currencyService.getDefaultCurrency(userId);
    const places = await this.currencyService.getReportPlaces(currency);
    const atTransferAmounts = (
      amount: number,
      row: Transaction,
      split?: TransactionSplit,
    ): FxConversion | null =>
      convertAtTransferAmounts(
        amount,
        {
          amount: Number(split ? split.amount : row.amount),
          currencyCode: row.currencyCode,
        },
        transferCounterpartOf(row, split),
        currency,
      );
    // A row whose every line converts at its transfer's own amounts needs no
    // rate history, so it does not widen the span the index loads.
    const needsMarketRate = (tx: Transaction): boolean =>
      tx.isSplit && tx.splits && tx.splits.length > 0
        ? tx.splits.some(
            (split) =>
              atTransferAmounts(Number(split.amount), tx, split) === null,
          )
        : atTransferAmounts(Number(tx.amount), tx) === null;
    const convertRow = await this.currencyService.buildConverter(
      transactions
        .filter(needsMarketRate)
        .map((tx) => transactionRateBasis(tx, currency)),
      currency,
    );
    const gaps = new ConversionGaps();
    const convert: RowConverter["convert"] = (amount, row, split) => {
      if (amount === 0) return FxConversion.identity(0);
      const converted =
        atTransferAmounts(amount, row, split) ??
        convertRow(amount, transactionRateBasis(row, currency));
      if (converted === null) gaps.record(row.currencyCode);
      return converted;
    };
    const onExclusion = (currency: string, unit: string) =>
      gaps.record(currency, `left-out:${unit}`);
    const provisionalRows = new Set<string>();
    const transactionAverage =
      config.metric === MetricType.AVERAGE && !config.transferMeasure;
    const overlappingTotal =
      groupBy === GroupByType.TAG &&
      config.metric !== MetricType.AVERAGE &&
      isSignedMoney(config.direction, config.metric);
    // The numerator and its FX exclusions use the same category/currency
    // parts as an ungrouped total. Each eligible parent contributes one unit.
    const population =
      transactionAverage || overlappingTotal
        ? createNetCells(
            config.direction,
            MetricType.TOTAL_AMOUNT,
            onExclusion,
            (row) => provisionalRows.add(row),
          )
        : undefined;
    return {
      currency,
      places,
      gaps,
      budgetIncomeMissingRatePairs: new Set<string>(),
      provisionalRows,
      population,
      onGroupExclusion: population ? undefined : onExclusion,
      convert,
      convertLine(line, row) {
        const value = convert(line.amount, row, line.split);
        population?.add("total", { ...line, unit: row.id }, value);
        return value;
      },
    };
  }

  /**
   * Whether a row that could not be converted still belongs in a group. A count
   * needs no rate, so the count metric keeps every row; every money figure
   * leaves the row out of the group's sum and its row count alike.
   */
  private keepsUnconverted(metric: MetricType): boolean {
    return metric === MetricType.COUNT;
  }

  /** Records a provisional row whose amount a kept group summed. */
  private inAFigure(conv: RowConverter): (row: string) => void {
    return (row) => conv.provisionalRows.add(row);
  }

  /**
   * How many provisional amounts the report's figures hold (design section 6,
   * P5). A count metric sums no amount, so an estimate is in none of its
   * figures; every other metric, a transaction list included, counts each
   * provisional row whose amount converted into a figure once.
   */
  private provisionalCount(conv: RowConverter, metric: MetricType): number {
    return metric === MetricType.COUNT ? 0 : conv.provisionalRows.size;
  }

  async create(
    userId: string,
    dto: CreateCustomReportDto,
  ): Promise<CustomReport> {
    this.validateCustomTimeframe(dto.timeframeType, dto.config);
    this.validateTransferMeasure(dto.config);
    validatePivotLayout(dto.viewType, dto.config);

    const saved = await withScopedDb(this.dataSource, (m) => {
      const repo = m.getRepository(CustomReport);
      // Use the stored layout default for API callers that omit groupBy.
      const groupBy = dto.groupBy ?? GroupByType.CATEGORY;
      const report = repo.create({
        ...dto,
        userId,
        groupBy,
        config: resolveReportConfig(groupBy, dto.config),
        filters: dto.filters || {},
      });
      return repo.save(report);
    });

    this.actionHistoryService.record(userId, {
      entityType: "custom_report",
      entityId: saved.id,
      action: "create",
      afterData: { ...saved },
      description: `Created report "${saved.name}"`,
      descriptionKey: "createdReport",
      descriptionParams: { name: saved.name },
    });

    return saved;
  }

  async findAll(userId: string): Promise<CustomReport[]> {
    const reports = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(CustomReport).find({
        where: { userId },
        order: { sortOrder: "ASC", createdAt: "DESC" },
      }),
    );
    return reports.map((report) => ({
      ...report,
      config: resolveReportConfig(report.groupBy, report.config),
    }));
  }

  async findOne(userId: string, id: string): Promise<CustomReport> {
    const report = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(CustomReport).findOne({
        where: { id, userId },
      }),
    );

    if (!report) {
      throw new NotFoundException(
        tr("errors.reports.notFound", `Report with ID ${id} not found`, { id }),
      );
    }

    return {
      ...report,
      config: resolveReportConfig(report.groupBy, report.config),
    };
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateCustomReportDto,
  ): Promise<CustomReport> {
    const report = await this.findOne(userId, id);
    const beforeData = { ...report };

    // Validate custom timeframe using the effective values after merge
    const effectiveTimeframe = dto.timeframeType ?? report.timeframeType;
    const effectiveConfig = dto.config
      ? { ...report.config, ...dto.config }
      : report.config;
    this.validateCustomTimeframe(effectiveTimeframe, effectiveConfig);
    this.validateTransferMeasure(effectiveConfig);
    validatePivotLayout(dto.viewType ?? report.viewType, effectiveConfig);

    // SECURITY: Explicit property mapping instead of Object.assign to prevent mass assignment
    if (dto.name !== undefined) report.name = dto.name;
    if (dto.description !== undefined) report.description = dto.description;
    if (dto.icon !== undefined) report.icon = dto.icon;
    if (dto.backgroundColor !== undefined)
      report.backgroundColor = dto.backgroundColor;
    if (dto.viewType !== undefined) report.viewType = dto.viewType;
    if (dto.timeframeType !== undefined)
      report.timeframeType = dto.timeframeType;
    if (dto.groupBy !== undefined) report.groupBy = dto.groupBy;
    if (dto.isFavourite !== undefined) report.isFavourite = dto.isFavourite;
    if (dto.sortOrder !== undefined) report.sortOrder = dto.sortOrder;

    // Replace config if provided (full replacement so cleared fields take effect)
    if (dto.config) {
      report.config = resolveReportConfig(report.groupBy, {
        ...report.config,
        ...dto.config,
      });
    }

    // Replace filters if provided (full replacement so cleared filters take effect)
    if (dto.filters) {
      report.filters = dto.filters as ReportFilters;
    }

    const saved = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(CustomReport).save(report),
    );

    this.actionHistoryService.record(userId, {
      entityType: "custom_report",
      entityId: id,
      action: "update",
      beforeData,
      afterData: { ...saved },
      description: `Updated report "${saved.name}"`,
      descriptionKey: "updatedReport",
      descriptionParams: { name: saved.name },
    });

    return saved;
  }

  async remove(userId: string, id: string): Promise<void> {
    const report = await this.findOne(userId, id);
    const beforeData = { ...report };
    await withScopedDb(this.dataSource, (m) =>
      m.getRepository(CustomReport).remove(report),
    );

    this.actionHistoryService.record(userId, {
      entityType: "custom_report",
      entityId: beforeData.id,
      action: "delete",
      beforeData,
      description: `Deleted report "${beforeData.name}"`,
      descriptionKey: "deletedReport",
      descriptionParams: { name: beforeData.name },
    });
  }

  async execute(
    userId: string,
    id: string,
    overrides?: ExecuteReportDto,
  ): Promise<ReportResult> {
    const stored = await this.findOne(userId, id);
    this.validateTransferMeasure(stored.config);
    // Under a transfer measure the aggregation reads legs only, the measure in
    // the direction's place (`aggregationConfig`); the SQL reads the measure
    // itself. Without one this is the stored configuration.
    const report = {
      ...stored,
      config: aggregationConfig(stored.groupBy, stored.config),
    };

    // Use override timeframe if provided, otherwise use saved report timeframe
    const effectiveTimeframe = overrides?.timeframeType || report.timeframeType;

    // Calculate date range
    const {
      startDate,
      endDate,
      label: timeframeLabel,
    } = this.getDateRange(
      effectiveTimeframe,
      overrides?.startDate || report.config.customStartDate,
      overrides?.endDate || report.config.customEndDate,
    );

    // The effective category groups, resolved once for the whole report
    // (section 4 of docs/specs/category-tax-groups.md): read by the
    // group filter's query and by the CATEGORY_GROUP grouping alike. A saved
    // id list may name only deleted groups, which filter nothing
    // (`categoryGroupFilterOf`): the scope is loaded to tell, so the raw
    // length only decides whether to look.
    // A pivot table reads its two axes in the grouping's place.
    const pivot =
      report.viewType === ReportViewType.PIVOT_TABLE
        ? (report.config.pivot ?? undefined)
        : undefined;
    const pivotFields = pivot ? [pivot.rows.field, pivot.columns.field] : [];
    const byGroup = pivot
      ? pivotFields.includes(PivotField.CATEGORY_GROUP)
      : report.groupBy === GroupByType.CATEGORY_GROUP;
    const groupScope =
      byGroup || (report.filters.categoryGroupIds?.length ?? 0) > 0
        ? await withScopedDb(this.dataSource, (m) =>
            loadCategoryGroupScope(m, userId),
          )
        : undefined;

    // Query transactions with filters
    const { transactions: selected, truncated } =
      await this.getFilteredTransactions(
        userId,
        startDate,
        endDate,
        report.filters,
        report.config,
        groupScope,
      );
    // A split parent reached the aggregators whatever its own sign, so its lines
    // are narrowed here, where each line's own amount and kind are readable.
    const transactions = this.narrowSplitLines(selected, report.config);

    // Only fetch category/payee maps when the report groups by them (avoid over-fetching)
    const categoryMap = new Map<string, Category>();
    const payeeMap = new Map<string, Payee>();

    if (
      pivot
        ? pivotFields.includes(PivotField.CATEGORY) ||
          pivotFields.includes(PivotField.INCOME_EXPENSE)
        : report.groupBy === GroupByType.CATEGORY
    ) {
      const categories = await withScopedDb(this.dataSource, (m) =>
        m.getRepository(Category).find({
          where: { userId },
        }),
      );
      for (const c of categories) categoryMap.set(c.id, c);
    }
    if (
      pivot
        ? pivotFields.includes(PivotField.PAYEE)
        : report.groupBy === GroupByType.PAYEE
    ) {
      const payees = await withScopedDb(this.dataSource, (m) =>
        m.getRepository(Payee).find({ where: { userId } }),
      );
      for (const p of payees) payeeMap.set(p.id, p);
    }

    const converter = await this.createConverter(
      userId,
      transactions,
      report.config,
      pivot ? GroupByType.NONE : report.groupBy,
    );
    if (pivot) {
      // A tag filter leaves each row only the tags it named; a Tag key axis
      // reads every tag a line has.
      const allTags =
        pivotFields.includes(PivotField.TAG_KEY) &&
        filtersByTag(report.filters.filterGroups ?? [])
          ? await withScopedDb(this.dataSource, (m) =>
              loadAllLineTags(m, transactions),
            )
          : undefined;
      const saleScope = realizedSaleScope(
        pivot,
        report.config,
        report.filters,
        categoryGroupFilterOf(report.filters.categoryGroupIds, groupScope) !==
          undefined,
      );
      const sales =
        saleScope && saleScope.leftOut.length === 0
          ? await this.readRealizedSales(
              userId,
              { startDate, endDate },
              saleScope.accountIds,
              converter.currency,
            )
          : undefined;
      const outcome = buildPivot({
        transactions,
        config: report.config,
        pivot,
        conv: {
          places: converter.places,
          convert: (line, tx) => converter.convert(line.amount, tx, line.split),
          onLeftOut: (currency, unit) =>
            converter.gaps.record(currency, `left-out:${unit}`),
          onProvisional: (row) => converter.provisionalRows.add(row),
        },
        ctx: {
          categoryMap,
          payeeMap,
          groupScope,
          transferMeasure: !!report.config.transferMeasure,
          allTags,
        },
        truncated,
        ...(sales ? { sales } : {}),
      });
      const summary = {
        ...outcome.summary,
        provisionalCount: this.provisionalCount(
          converter,
          report.config.metric,
        ),
      };
      const reconcileKey = pivot.reconcileAccounts
        ? reconcileTagKeyOf(pivot)
        : undefined;
      const reconciliation = reconcileKey
        ? await reconcilePivot(
            this.dataSource,
            {
              userId,
              filters: report.filters,
              tagKey: reconcileKey,
              endDate,
            },
            {
              currency: converter.currency,
              places: converter.places,
              buildConverter: (rows) =>
                this.currencyService.buildConverter(rows, converter.currency),
            },
          )
        : undefined;
      return {
        reportId: report.id,
        ...(isSignedMoney(report.config.direction, report.config.metric)
          ? { signedTotal: true as const }
          : {}),
        name: report.name,
        viewType: report.viewType,
        groupBy: report.groupBy,
        timeframe: { startDate, endDate, label: timeframeLabel },
        data: [],
        summary,
        currency: converter.currency,
        missingCurrencies: converter.gaps.missingCurrencies,
        excludedCount: converter.gaps.excludedCount,
        provisionalCount: summary.provisionalCount,
        truncated,
        pivot: {
          ...outcome.pivot,
          ...(reconciliation ? { reconciliation } : {}),
          ...(saleScope
            ? {
                realized: {
                  leftOut: saleScope.leftOut,
                  ...realizedGapsOf(sales ?? []),
                },
              }
            : {}),
        },
      };
    }
    let rows = this.aggregateGroups(
      transactions,
      report.groupBy,
      report.config,
      categoryMap,
      payeeMap,
      converter,
      groupScope,
    );
    // For BUDGET_VARIANCE metric with CATEGORY grouping, enrich with budget data
    if (
      report.config.metric === MetricType.BUDGET_VARIANCE &&
      report.groupBy === GroupByType.CATEGORY
    ) {
      rows = await this.enrichWithBudgetVariance(
        userId,
        rows,
        startDate,
        endDate,
        categoryMap,
        converter,
        report,
        categoryGroupFilterOf(report.filters.categoryGroupIds, groupScope) !==
          undefined,
      );
    }

    const signedMeasure =
      !(
        report.groupBy === GroupByType.NONE &&
        report.config.metric === MetricType.NONE
      ) && isSignedMoney(report.config.direction, report.config.metric);

    // Apply custom sorting if configured
    if (report.config.sortBy) {
      // A saved percentage sort keeps its direction after signed totals stop
      // exposing shares. Rank by the monetary value those shares used to order.
      // A grouped row carries its group's name only as its label, so a sort
      // by the column the report is grouped by orders by that label.
      const sortBy =
        report.config.sortBy === TableColumn.PERCENTAGE && signedMeasure
          ? TableColumn.VALUE
          : GROUPED_LABEL_COLUMN[report.groupBy] === report.config.sortBy
            ? TableColumn.LABEL
            : report.config.sortBy;
      rows = this.sortData(
        rows,
        sortBy,
        report.config.sortDirection || SortDirection.DESC,
      );
    }

    // Calculate summary
    const summary = this.calculateSummary(
      rows,
      converter,
      report.config.metric,
      truncated,
    );
    const data = rows.map((row) => row.point);

    return {
      reportId: report.id,
      ...(signedMeasure ? { signedTotal: true as const } : {}),
      name: report.name,
      viewType: report.viewType,
      groupBy: report.groupBy,
      timeframe: {
        startDate,
        endDate,
        label: timeframeLabel,
      },
      data,
      summary,
      currency: converter.currency,
      missingCurrencies: converter.gaps.missingCurrencies,
      ...(converter.budgetIncomeMissingRatePairs.size > 0 && {
        budgetIncomeMissingRatePairs: [
          ...converter.budgetIncomeMissingRatePairs,
        ].sort(),
      }),
      excludedCount: converter.gaps.excludedCount,
      provisionalCount: summary.provisionalCount,
      truncated,
      tableColumns: report.config.tableColumns,
    };
  }

  /**
   * The realized sales of a report's window: the replay the Realized Gains
   * report and Income vs Expenses read, over the accounts the report names
   * (`undefined` is every account, an empty list none).
   */
  private async readRealizedSales(
    userId: string,
    window: { startDate: string; endDate: string },
    accountIds: string[] | undefined,
    currency: string,
  ): Promise<PivotSale[]> {
    // The replay reads an empty list as every account.
    if (accountIds?.length === 0) return [];
    const entries = await this.investmentTransactions.getRealizedGains(userId, {
      ...window,
      accountIds,
    });
    if (entries.length === 0) return [];
    const ids = [...new Set(entries.map((entry) => entry.accountId))];
    const accounts = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Account).find({
        where: { userId, id: In(ids) },
        select: { id: true, name: true, accountType: true },
      }),
    );
    const byId = new Map(accounts.map((account) => [account.id, account]));
    return entries.map((entry) => {
      const sale = realizedSaleOf(entry);
      return {
        ...sale,
        // A gain stated in another currency is not one of this report's.
        gain: sale.currency === currency ? sale.gain : null,
        id: entry.transactionId,
        accountId: entry.accountId,
        account: byId.get(entry.accountId) ?? null,
        transactionDate: sale.date,
      };
    });
  }

  /**
   * A transfer measure reads transfer legs, which no budget plans: a budget
   * variance under one is refused (docs/specs/transfer-categories.md section
   * 8.2).
   */
  private validateTransferMeasure(config?: Partial<ReportConfig> | null): void {
    if (
      config?.transferMeasure &&
      config.metric === MetricType.BUDGET_VARIANCE
    ) {
      throw new BadRequestException(
        tr(
          "errors.reports.transferMeasureBudgetVariance",
          "A transfer measure cannot be combined with a budget variance",
        ),
      );
    }
  }

  private validateCustomTimeframe(
    timeframeType?: TimeframeType,
    config?: Partial<ReportConfig>,
  ): void {
    if (timeframeType !== TimeframeType.CUSTOM) {
      return;
    }
    if (!config?.customStartDate || !config?.customEndDate) {
      throw new BadRequestException(
        tr(
          "errors.reports.customTimeframeMissingDates",
          "Custom timeframe requires both start and end dates",
        ),
      );
    }
  }

  private getDateRange(
    timeframeType: TimeframeType,
    customStart?: string,
    customEnd?: string,
  ): { startDate: string; endDate: string; label: string } {
    // The user's day, not the server's (todayYMD reads the request zone).
    const today = localDateForColumn(todayYMD());
    const endDate = format(today, "yyyy-MM-dd");
    let startDate: string;
    let label: string;

    switch (timeframeType) {
      case TimeframeType.LAST_7_DAYS:
        startDate = format(subDays(today, 7), "yyyy-MM-dd");
        label = "Last 7 Days";
        break;
      case TimeframeType.LAST_30_DAYS:
        startDate = format(subDays(today, 30), "yyyy-MM-dd");
        label = "Last 30 Days";
        break;
      case TimeframeType.LAST_MONTH: {
        const lastMonth = subMonths(today, 1);
        startDate = format(startOfMonth(lastMonth), "yyyy-MM-dd");
        const lastMonthEnd = format(endOfMonth(lastMonth), "yyyy-MM-dd");
        label = format(lastMonth, "MMMM yyyy");
        return { startDate, endDate: lastMonthEnd, label };
      }
      case TimeframeType.LAST_3_MONTHS:
        startDate = format(subMonths(today, 3), "yyyy-MM-dd");
        label = "Last 3 Months";
        break;
      case TimeframeType.LAST_6_MONTHS:
        startDate = format(subMonths(today, 6), "yyyy-MM-dd");
        label = "Last 6 Months";
        break;
      case TimeframeType.LAST_12_MONTHS:
        startDate = format(subMonths(today, 12), "yyyy-MM-dd");
        label = "Last 12 Months";
        break;
      case TimeframeType.LAST_YEAR: {
        const lastYear = subYears(today, 1);
        startDate = format(startOfYear(lastYear), "yyyy-MM-dd");
        const lastYearEnd = format(endOfYear(lastYear), "yyyy-MM-dd");
        label = format(lastYear, "yyyy");
        return { startDate, endDate: lastYearEnd, label };
      }
      case TimeframeType.YEAR_TO_DATE:
        startDate = format(startOfYear(today), "yyyy-MM-dd");
        label = "Year to Date";
        break;
      case TimeframeType.CUSTOM:
        if (!customStart || !customEnd) {
          throw new BadRequestException(
            tr(
              "errors.reports.customTimeframeMissingDates",
              "Custom timeframe requires both start and end dates",
            ),
          );
        }
        startDate = customStart;
        label = "Custom Range";
        return { startDate, endDate: customEnd, label };
      default:
        startDate = format(subMonths(today, 3), "yyyy-MM-dd");
        label = "Last 3 Months";
    }

    return { startDate, endDate, label };
  }

  /**
   * Narrows each split parent to the lines this report asked for, and drops a
   * parent left with none.
   *
   * Two decisions the SQL could only make about the PARENT, and a split parent
   * is not its lines:
   *
   * - **Direction** (the NONE metric's list of transactions only; every other
   *   metric nets both signs, see `report-net-cells.ts`). `transaction.amount`
   *   is the sum of every line, so its sign is nobody's direction: a -60
   *   expense beside a +500 embedded SELL is a +440 parent (audit
   *   F-CUSTOM-DIR-001).
   * - **Transfers.** `transaction.isTransfer` is false on a split parent that
   *   carries a transfer LINE, so `includeTransfers: false` counted a -200
   *   transfer inside a -260 parent as 260 of spending.
   *
   * Both are the user's own configuration, applied to the representation the
   * decision belongs to -- which is what the built-in split-row-granular reports
   * have always done with the same rows. Investment provenance is NOT decided
   * here: the aggregators ask `ordinarySplitLines` for that, because it is a
   * property of the data rather than of the report.
   */
  private narrowSplitLines(
    transactions: Transaction[],
    config: ReportConfig,
  ): Transaction[] {
    // A transfer measure reads a split's transfer lines only (the query
    // selected them; this holds the parent to them whatever it hydrated).
    if (config.transferMeasure) {
      return transactions.flatMap((tx) => {
        if (!tx.isSplit || !tx.splits || tx.splits.length === 0) return [tx];
        const lines = tx.splits.filter(
          (split) => split.transferAccountId != null,
        );
        return lines.length === 0
          ? []
          : [{ ...tx, splits: lines } as Transaction];
      });
    }
    // The query selects direction and category on the joined posting. Transfer
    // splits still require their own eligibility check before aggregation.
    if (config.includeTransfers) return transactions;

    return transactions.flatMap((tx) => {
      if (!tx.isSplit || !tx.splits || tx.splits.length === 0) return [tx];

      const splits = tx.splits.filter(
        (split) => split.transferAccountId == null,
      );
      if (splits.length === 0) return [];

      // A shallow copy: the entity is not re-saved, and the aggregators read
      // only `splits` plus the parent's own scalar fields.
      return [{ ...tx, splits } as Transaction];
    });
  }

  /**
   * The accounts this report explicitly names.
   *
   * Not "does the report restrict itself to accounts": a boolean cannot express
   * a mixed OR group, and both of its answers are wrong for one shape.
   * Conditions WITHIN a group are OR'd, groups are AND'ed, so
   * `[account = Brokerage, category = Salary]` explicitly asks for Brokerage
   * rows while `[account = Chequing, payee = Acme]` asks for none -- and a single
   * boolean that admits the first also admits the second (or refuses both).
   * The ids let the caller ask the question per row instead.
   *
   * Advanced filter groups REPLACE the legacy filters in
   * `getFilteredTransactions`, so a report holding groups and a stale
   * `accountIds` names nothing; and a condition carrying no values (what the
   * filter builder saves for a half-finished one) adds no SQL, so it names
   * nothing either.
   */
  private explicitAccountIds(filters: CustomReport["filters"]): string[] {
    const groups = filters.filterGroups ?? [];
    const named =
      groups.length > 0
        ? groups.flatMap((group) =>
            (group.conditions ?? [])
              .filter((condition) => condition.field === "account")
              .flatMap((condition) =>
                Array.isArray(condition.value)
                  ? condition.value.filter(Boolean)
                  : condition.value
                    ? [condition.value]
                    : [],
              ),
          )
        : (filters.accountIds ?? []);
    return [...new Set(named)];
  }

  /**
   * The category ids the report's `categoryGroupIds` filter admits, read off
   * the scope resolved once for the execution; `undefined` when the report
   * has no such filter.
   */
  private categoryGroupFilter(
    filters: CustomReport["filters"],
    groupScope?: CategoryGroupScope,
  ): CategoryGroupFilter | undefined {
    return categoryGroupFilterOf(filters.categoryGroupIds, groupScope);
  }

  private async getFilteredTransactions(
    userId: string,
    startDate: string,
    endDate: string,
    filters: CustomReport["filters"],
    config: ReportConfig,
    groupScope?: CategoryGroupScope,
  ): Promise<{ transactions: Transaction[]; truncated: boolean }> {
    return withScopedDb(this.dataSource, async (m) => {
      const queryBuilder = m
        .getRepository(Transaction)
        .createQueryBuilder("transaction")
        .leftJoinAndSelect("transaction.account", "account")
        .leftJoinAndSelect("transaction.category", "category")
        .leftJoinAndSelect("category.parent", "categoryParent")
        .leftJoinAndSelect("transaction.payee", "payee")
        .leftJoinAndSelect("transaction.tags", "tags")
        .leftJoinAndSelect("transaction.splits", "splits")
        // Hydrated so an embedded investment line is recognisable by BOTH of its
        // representations, exactly as the raw-SQL reports recognise it.
        .leftJoinAndSelect("splits.investmentTransaction", "splitInvestmentTx")
        .leftJoinAndSelect("splits.category", "splitCategory")
        .leftJoinAndSelect("splitCategory.parent", "splitCategoryParent")
        .leftJoinAndSelect("splits.tags", "splitTags")
        // For a blank-payee transfer the row label resolves from the
        // counterpart account (issue #1214). Restricted to same-owner legs in
        // SQL: reports have no delegation mask, and an unrestricted join
        // would leak a cross-owner counterpart's live account name after
        // unshare. A cross-owner transfer simply falls back to its
        // description here.
        .leftJoinAndSelect(
          "transaction.linkedTransaction",
          "linkedTransaction",
          "linkedTransaction.userId = transaction.userId",
        )
        .leftJoinAndSelect("linkedTransaction.account", "linkedAccount")
        // A transfer leg in a foreign currency converts at the amounts its
        // transfer moved (discussion #2139), read off the other side whether
        // or not the filters keep it: the parent's line that links back to a
        // split transfer's counterpart, and a split line's own counterpart,
        // both restricted to the reader's ledger like the join above. Context
        // for the conversion only, never a row of the report, so only the
        // columns `transferCounterpartOf` reads are selected: this query
        // already multiplies tags by splits by split tags, and a whole
        // transaction hydrated per joined row is weight the report never reads.
        .leftJoin(
          "linkedTransaction.splits",
          "linkedSplits",
          "linkedSplits.linkedTransactionId = transaction.id",
        )
        .addSelect([
          "linkedSplits.id",
          "linkedSplits.amount",
          "linkedSplits.linkedTransactionId",
          "linkedSplits.transferAccountId",
        ])
        .leftJoin(
          "splits.linkedTransaction",
          "splitLinkedTransaction",
          "splitLinkedTransaction.userId = transaction.userId",
        )
        .addSelect([
          "splitLinkedTransaction.id",
          "splitLinkedTransaction.amount",
          "splitLinkedTransaction.currencyCode",
          "splitLinkedTransaction.linkedTransactionId",
          "splitLinkedTransaction.amountIsProvisional",
        ])
        .where("transaction.userId = :userId", { userId })
        .andWhere("transaction.transactionDate >= :startDate", { startDate })
        .andWhere("transaction.transactionDate <= :endDate", { endDate })
        .andWhere("transaction.status != 'VOID'");

      // INV-REPORT-001: a custom report reads the same ledger as the built-in
      // ones, so it owes the same answer. The cash leg a free-standing trade
      // generated is never ordinary cash -- including when an explicit funding
      // account put that leg in an ordinary account, where no account-type
      // predicate could see it.
      queryBuilder.andWhere(
        investmentLinkedTransactionExclusion("transaction"),
      );
      // The securities sleeve is noise in a whole-ledger figure -- built-in
      // reports have no account picker, so they always drop it -- but here the
      // user may have named that very account, and answering an explicitly
      // scoped report with nothing is worse than showing the rows they asked to
      // see. The exception is per ROW, not per report: a filter group reading
      // `account = Brokerage OR category = Salary` names Brokerage, while
      // `account = Chequing OR payee = Acme` does not name it, and a
      // whole-report boolean cannot tell those apart (audit F-CUSTOM-OR-001).
      const explicitAccountIds = this.explicitAccountIds(filters);
      if (explicitAccountIds.length === 0) {
        queryBuilder.andWhere(brokerageExclusionForEntity("account"));
      } else {
        queryBuilder.andWhere(
          new Brackets((scope) => {
            scope
              .where(brokerageExclusionForEntity("account"))
              .orWhere(
                "transaction.accountId IN (:...explicitReportAccountIds)",
                { explicitReportAccountIds: explicitAccountIds },
              );
          }),
        );
      }
      // The embedded-investment half cannot be expressed here at all: the parent
      // is a real row carrying real ordinary cash beside the investment line, so
      // it is classified per line during aggregation.

      // Advanced filter groups take precedence over legacy filters
      if (filters.filterGroups && filters.filterGroups.length > 0) {
        // Resolved once per text condition, in the user's number and date
        // formats, so the Brackets below stay synchronous.
        const textSearches = new Map<string, ParsedSearch | undefined>();
        // Each tag pattern names the tags it matches as they are NOW, so a
        // tag created after the report was saved is read (issue #3059).
        const tagPatternIds = await resolveTagPatternIds(
          m,
          userId,
          filters.filterGroups,
        );
        for (const [gi, group] of filters.filterGroups.entries()) {
          for (const [ci, condition] of (group.conditions ?? []).entries()) {
            if (condition.field !== "text") continue;
            const raw = Array.isArray(condition.value)
              ? condition.value[0] || ""
              : condition.value;
            textSearches.set(
              `${gi}:${ci}`,
              await resolveTransactionSearch(m, userId, raw),
            );
          }
        }
        this.applyFilterGroups(
          queryBuilder,
          filters.filterGroups,
          textSearches,
          tagPatternIds,
        );
      } else {
        // Legacy simple filters (backward compat)
        if (filters.accountIds && filters.accountIds.length > 0) {
          queryBuilder.andWhere("transaction.accountId IN (:...accountIds)", {
            accountIds: filters.accountIds,
          });
        }

        if (filters.categoryIds && filters.categoryIds.length > 0) {
          queryBuilder.andWhere(
            "(transaction.categoryId IN (:...categoryIds) OR splits.categoryId IN (:...categoryIds))",
            { categoryIds: filters.categoryIds },
          );
        }

        if (filters.payeeIds && filters.payeeIds.length > 0) {
          queryBuilder.andWhere("transaction.payeeId IN (:...payeeIds)", {
            payeeIds: filters.payeeIds,
          });
        }

        // INV-SEARCH-001 (audit A26-L12): the one search door, so `%` and `_`
        // are literals and the report reads the string as the register does.
        await applyTransactionSearch(m, queryBuilder, filters.searchText, {
          userId,
          transaction: "transaction",
          splits: "splits",
          grain: "split",
          paramPrefix: "rsrch",
        });
      }

      // The category group filter, on each line's own category: a split line
      // by its line's, so only the lines in the named groups are hydrated, as
      // the category filter narrows them. ANDed with every filter above.
      const groupFilter = this.categoryGroupFilter(filters, groupScope);
      if (groupFilter) {
        const lineCategory =
          "CASE WHEN transaction.isSplit THEN splits.categoryId ELSE transaction.categoryId END";
        queryBuilder.andWhere(
          new Brackets((scope) => {
            scope.where(
              groupFilter.categoryIds.length > 0
                ? `${lineCategory} IN (:...reportGroupCategoryIds)`
                : "1 = 0",
              { reportGroupCategoryIds: groupFilter.categoryIds },
            );
            if (groupFilter.includeUncategorized) {
              scope.orWhere(`${lineCategory} IS NULL`);
            }
          }),
        );
      }

      // Select the posting that supplies the amount. A split parent can carry
      // both directions and both category types in the same transaction.
      const amount =
        "CASE WHEN transaction.isSplit THEN splits.amount ELSE transaction.amount END";
      const measure = config.transferMeasure;
      if (measure) {
        // Transfer legs only, whatever category they hold: a whole leg or a
        // split's transfer line (INV-REPORT-006). The measure, not the
        // direction, picks the sign, and Include transfers does not apply
        // (docs/specs/transfer-categories.md section 8.2).
        queryBuilder.andWhere(TRANSFER_LEG_SQL);
        if (measure === TransferMeasure.OUTGOING)
          queryBuilder.andWhere(`${amount} < 0`);
        if (measure === TransferMeasure.INCOMING)
          queryBuilder.andWhere(`${amount} > 0`);
      }
      if (!measure && config.direction === DirectionFilter.INCOMING)
        queryBuilder.andWhere(`${amount} > 0`);
      if (!measure && config.direction === DirectionFilter.OUTGOING)
        queryBuilder.andWhere(`${amount} < 0`);
      const categoryType = measure ? undefined : config.categoryType;
      if (
        categoryType === ReportCategoryType.INCOME ||
        categoryType === ReportCategoryType.EXPENSE
      ) {
        queryBuilder.andWhere(
          "CASE WHEN transaction.isSplit THEN splitCategory.categoryType ELSE category.categoryType END = :reportCategoryType",
          {
            reportCategoryType:
              categoryType === ReportCategoryType.INCOME ? "income" : "expense",
          },
        );
      } else if (categoryType === ReportCategoryType.UNCATEGORIZED) {
        queryBuilder.andWhere(
          uncategorizedSql({
            transaction: "transaction",
            splits: "splits",
            grain: "split",
          }),
        );
      }

      // Filter transfers
      if (!measure && !config.includeTransfers) {
        queryBuilder.andWhere("transaction.isTransfer = false");
      }

      // M29: Limit result set to prevent unbounded memory consumption. One row
      // past the limit proves rows were dropped (the newest, by the order), so
      // the report says it is truncated instead of presenting a short total.
      // The register's order, so same-day rows of a list read as they do in
      // the register and the cut at the limit is the same on every run.
      const rows = await applyRegisterOrder(queryBuilder, "transaction", "ASC")
        .take(REPORT_ROW_LIMIT + 1)
        .getMany();
      const postings = await this.readPostingRows(
        m,
        userId,
        startDate,
        endDate,
        filters,
        config,
        groupFilter,
      );
      // One row set, in date order, under one limit: each read holds its
      // earliest REPORT_ROW_LIMIT + 1 rows, so the earliest REPORT_ROW_LIMIT
      // of the two together are among them, and one past the limit proves
      // rows were dropped. The sort is stable, so same-day ledger rows keep
      // the register's order.
      const merged =
        postings.length === 0
          ? rows
          : [...rows, ...postings].sort((a, b) =>
              String(a.transactionDate).localeCompare(
                String(b.transactionDate),
              ),
            );
      return {
        transactions: merged.slice(0, REPORT_ROW_LIMIT),
        truncated: merged.length > REPORT_ROW_LIMIT,
      };
    });
  }

  /**
   * The categorized charges and distributions of investment transactions
   * (`docs/specs/investment-charges.md` section 9.4), as rows of the report's
   * own, one per investment transaction, category and rate basis. Their cash
   * rows are excluded above by linkage, so each is counted once. The report's
   * filters apply as they apply to a ledger row: an account or a category
   * condition is matched; a payee, tag or text condition matches no posting,
   * which has none of them; a transfer measure reads legs only. A row's
   * `investmentTransactionId` is the investment transaction a drill-down
   * opens.
   */
  private async readPostingRows(
    m: EntityManager,
    userId: string,
    startDate: string,
    endDate: string,
    filters: CustomReport["filters"],
    config: ReportConfig,
    groupFilter?: CategoryGroupFilter,
  ): Promise<Transaction[]> {
    if (config.transferMeasure) return [];
    if (config.categoryType === ReportCategoryType.UNCATEGORIZED) return [];
    // A posting always has a category, so only the named categories match.
    if (groupFilter && groupFilter.categoryIds.length === 0) return [];
    const params: unknown[] = [userId, startDate, endDate];
    const bind = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };
    const listOf = (value: string | string[] | undefined) =>
      (Array.isArray(value) ? value : value ? [value] : []).filter(Boolean);
    const clauses: string[] = [];
    if (filters.filterGroups && filters.filterGroups.length > 0) {
      for (const group of filters.filterGroups) {
        const ors: string[] = [];
        for (const condition of group.conditions ?? []) {
          const values = listOf(condition.value);
          if (condition.field === "payee" && condition.exclude === true) {
            // A posting has no payee, so "every payee but these" keeps it.
            ors.push("true");
            continue;
          }
          if (condition.field === "tagPattern") {
            // A posting has no tags; an unfinished pattern is no condition.
            if (isFinishedTagPattern(condition)) ors.push("false");
            continue;
          }
          if (values.length === 0) continue;
          if (condition.field === "account") {
            ors.push(`p.account_id = ANY(${bind(values)}::uuid[])`);
          } else if (condition.field === "category") {
            // A posting has a category and is no transfer, so only the real
            // ids can match it.
            const { ids } = readCategoryCondition(condition);
            ors.push(
              ids.length > 0
                ? `p.category_id = ANY(${bind(ids)}::uuid[])`
                : "false",
            );
          } else if (
            condition.field !== "text" ||
            values.some((value) => value.trim() !== "")
          ) {
            // A payee, a tag or a search: a posting has none.
            ors.push("false");
          }
        }
        if (ors.length > 0) clauses.push(`(${ors.join(" OR ")})`);
      }
    } else {
      if ((filters.payeeIds?.length ?? 0) > 0) return [];
      if (filters.searchText && filters.searchText.trim() !== "") return [];
      if (filters.accountIds && filters.accountIds.length > 0) {
        clauses.push(`p.account_id = ANY(${bind(filters.accountIds)}::uuid[])`);
      }
      if (filters.categoryIds && filters.categoryIds.length > 0) {
        clauses.push(
          `p.category_id = ANY(${bind(filters.categoryIds)}::uuid[])`,
        );
      }
    }
    if (groupFilter) {
      clauses.push(
        `p.category_id = ANY(${bind(groupFilter.categoryIds)}::uuid[])`,
      );
    }
    if (config.direction === DirectionFilter.INCOMING) {
      clauses.push("p.amount > 0");
    } else if (config.direction === DirectionFilter.OUTGOING) {
      clauses.push("p.amount < 0");
    }
    if (
      config.categoryType === ReportCategoryType.INCOME ||
      config.categoryType === ReportCategoryType.EXPENSE
    ) {
      clauses.push(
        `c.category_type = ${bind(
          config.categoryType === ReportCategoryType.INCOME
            ? "income"
            : "expense",
        )}`,
      );
    }
    const rows: Array<{
      investment_transaction_id: string;
      account_id: string;
      account_name: string;
      category_id: string;
      category_name: string;
      category_color: string | null;
      category_type: string | null;
      parent_id: string | null;
      parent_name: string | null;
      transaction_date: string;
      currency_code: string;
      original_currency_code: string | null;
      exchange_rate: string;
      memo: string | null;
      amount: string;
    }> = await m.query(
      `SELECT p.investment_transaction_id, p.account_id, a.name AS account_name,
              c.id AS category_id, c.name AS category_name,
              c.color AS category_color, c.category_type,
              parent.id AS parent_id, parent.name AS parent_name,
              TO_CHAR(p.transaction_date, 'YYYY-MM-DD') AS transaction_date,
              p.currency_code, p.original_currency_code, p.exchange_rate,
              MIN(p.memo) AS memo, SUM(p.amount) AS amount
         FROM ${investmentCategoryPostingsSql()} p
         JOIN categories c ON c.id = p.category_id AND c.user_id = p.user_id
         LEFT JOIN categories parent ON parent.id = c.parent_id
         JOIN accounts a ON a.id = p.account_id
        WHERE ${postingFilterSql("p", { user: "$1", from: "$2", to: "$3" })}
          AND p.amount IS NOT NULL
          ${clauses.map((clause) => `AND ${clause}`).join("\n          ")}
        GROUP BY p.investment_transaction_id, p.account_id, a.name, c.id,
                 c.name, c.color, c.category_type, parent.id, parent.name,
                 p.transaction_date, p.currency_code,
                 p.original_currency_code, p.exchange_rate
        HAVING SUM(p.amount) <> 0
        ORDER BY p.transaction_date, p.investment_transaction_id, c.id
        LIMIT ${REPORT_ROW_LIMIT + 1}`,
      params,
    );
    return rows.map(
      (row) =>
        ({
          // One row per investment transaction and category: unique, so a
          // list keys it; `investmentTransactionId` is what a drill-down opens.
          id: `${row.investment_transaction_id}:${row.category_id}`,
          investmentTransactionId: row.investment_transaction_id,
          userId,
          accountId: row.account_id,
          account: { id: row.account_id, name: row.account_name },
          categoryId: row.category_id,
          category: {
            id: row.category_id,
            name: row.category_name,
            color: row.category_color,
            categoryType: row.category_type,
            parentId: row.parent_id,
            parent: row.parent_id
              ? { id: row.parent_id, name: row.parent_name }
              : null,
          },
          payeeId: null,
          payee: null,
          payeeName: null,
          description: row.memo,
          tags: [],
          splits: [],
          isSplit: false,
          isTransfer: false,
          linkedTransaction: null,
          amountIsProvisional: false,
          amount: Number(row.amount),
          currencyCode: row.currency_code,
          originalCurrencyCode: row.original_currency_code,
          originalAmount: null,
          exchangeRate: Number(row.exchange_rate),
          transactionDate: row.transaction_date,
        }) as unknown as Transaction,
    );
  }

  private applyFilterGroups(
    queryBuilder: ReturnType<Repository<Transaction>["createQueryBuilder"]>,
    filterGroups: ReadonlyArray<FilterGroup>,
    textSearches: Map<string, ParsedSearch | undefined>,
    tagPatternIds: ReadonlyMap<string, string[]> = new Map(),
  ): void {
    // The ids a tag condition asks for: its own, or a pattern's resolved ones.
    const tagIdsOf = (
      condition: FilterCondition,
      gi: number,
      ci: number,
    ): string[] =>
      condition.field === "tagPattern"
        ? (tagPatternIds.get(`${gi}:${ci}`) ?? [])
        : [condition.value].flat().filter(Boolean);
    // A posting may satisfy different AND groups with different tags. Keep
    // the joined tags for the result rows, and test membership on the same
    // posting independently of which matching tag is currently hydrated.
    const tagGroups = filterGroups
      .map((group, gi) =>
        (group.conditions ?? []).flatMap((condition, ci) =>
          condition.field === "tag" || condition.field === "tagPattern"
            ? tagIdsOf(condition, gi, ci)
            : [],
        ),
      )
      .filter((ids) => ids.length > 0);
    const joinedTagIds = [...new Set(tagGroups.flat())];

    for (let gi = 0; gi < filterGroups.length; gi++) {
      const group = filterGroups[gi];
      if (!group.conditions || group.conditions.length === 0) continue;

      queryBuilder.andWhere(
        new Brackets((qb) => {
          for (let ci = 0; ci < group.conditions.length; ci++) {
            const condition = group.conditions[ci];
            const param = `p_g${gi}_c${ci}`;
            const method = ci === 0 ? "where" : "orWhere";

            switch (condition.field) {
              case "account": {
                const values = Array.isArray(condition.value)
                  ? condition.value
                  : [condition.value];
                if (values.length === 1) {
                  qb[method](`transaction.accountId = :${param}`, {
                    [param]: values[0],
                  });
                } else if (values.length > 1) {
                  qb[method](`transaction.accountId IN (:...${param})`, {
                    [param]: values,
                  });
                }
                break;
              }
              case "category": {
                const { ids, uncategorized, transfers } =
                  readCategoryCondition(condition);
                // No value: no condition, as the other fields.
                if (ids.length === 0 && !uncategorized && !transfers) break;
                qb[method](
                  new Brackets((inner) => {
                    if (ids.length > 0) {
                      inner
                        .orWhere(`transaction.categoryId IN (:...${param})`, {
                          [param]: ids,
                        })
                        .orWhere(`splits.categoryId IN (:...${param})`, {
                          [param]: ids,
                        });
                    }
                    if (uncategorized) {
                      inner.orWhere(
                        uncategorizedSql({
                          transaction: "transaction",
                          splits: "splits",
                          grain: "split",
                        }),
                      );
                    }
                    // Include transfers still decides whether legs are read
                    // at all: a saved report means what it says
                    // (docs/specs/transfer-categories.md section 8.1).
                    if (transfers) inner.orWhere(TRANSFER_LEG_SQL);
                  }),
                );
                break;
              }
              case "payee": {
                const values = Array.isArray(condition.value)
                  ? condition.value
                  : [condition.value];
                if (condition.exclude === true) {
                  // "Every payee but these": a row with no payee stays, and
                  // an empty list hides nothing.
                  const hidden = values.filter(Boolean);
                  qb[method](
                    hidden.length === 0
                      ? "TRUE"
                      : `(transaction.payeeId IS NULL OR transaction.payeeId <> ALL(:${param}))`,
                    hidden.length === 0 ? {} : { [param]: hidden },
                  );
                  break;
                }
                if (values.length === 1) {
                  qb[method](`transaction.payeeId = :${param}`, {
                    [param]: values[0],
                  });
                } else if (values.length > 1) {
                  qb[method](`transaction.payeeId IN (:...${param})`, {
                    [param]: values,
                  });
                }
                break;
              }
              case "tag":
              case "tagPattern": {
                if (
                  condition.field === "tagPattern" &&
                  !tagPatternIds.has(`${gi}:${ci}`)
                ) {
                  // No finished rule: no condition, as an empty tag list.
                  break;
                }
                const values = tagIdsOf(condition, gi, ci);
                if (condition.field === "tagPattern" && values.length === 0) {
                  // A pattern no tag fits matches no row, never every row.
                  qb[method]("FALSE");
                  break;
                }
                if (!values.length) break;
                // One array parameter per list, never one per id: a pattern's
                // list grows with the user's tags.
                const matchesJoined = (ids: string) =>
                  `(tags.id = ANY(:${ids}) OR splitTags.id = ANY(:${ids}))`;
                if (tagGroups.length < 2) {
                  qb[method](matchesJoined(param), { [param]: values });
                  break;
                }
                qb[method](
                  `(${matchesJoined("reportJoinedTagIds")} AND (
                    EXISTS (SELECT 1 FROM transaction_tags ttag
                            WHERE ttag.transaction_id = transaction.id
                              AND ttag.tag_id = ANY(:${param}))
                    OR EXISTS (SELECT 1 FROM transaction_split_tags stag
                               WHERE stag.transaction_split_id = splits.id
                                 AND stag.tag_id = ANY(:${param}))
                  ))`,
                  { [param]: values, reportJoinedTagIds: joinedTagIds },
                );
                break;
              }
              case "text": {
                // Through the search door (audit A26-L12). A blank value, or one
                // holding only empty terms, adds no condition: an empty
                // Brackets would render `()`.
                const parsed = textSearches.get(`${gi}:${ci}`);
                if (!searchNarrows(parsed)) break;
                qb[method](
                  new Brackets((inner) =>
                    applyParsedSearch(inner, parsed, {
                      transaction: "transaction",
                      splits: "splits",
                      grain: "split",
                      paramPrefix: `rsrch_g${gi}_c${ci}_`,
                    }),
                  ),
                );
                break;
              }
            }
          }
        }),
      );
    }
  }

  private aggregateGroups(
    transactions: Transaction[],
    groupBy: GroupByType,
    config: ReportConfig,
    categoryMap: Map<string, Category>,
    payeeMap: Map<string, Payee>,
    conv: RowConverter,
    groupScope?: CategoryGroupScope,
  ): ReportRow[] {
    const metric = config.metric;
    switch (groupBy) {
      case GroupByType.NONE:
        return this.aggregateNoGrouping(transactions, metric, config, conv);
      case GroupByType.CATEGORY:
        return this.aggregateByCategory(
          transactions,
          metric,
          config,
          categoryMap,
          conv,
        );
      case GroupByType.CATEGORY_GROUP:
        return this.aggregateByCategory(
          transactions,
          metric,
          config,
          categoryMap,
          conv,
          groupScope ?? categoryGroupScope([], new Map()),
        );
      case GroupByType.TAG:
        return this.aggregateByTag(transactions, config, conv);
      case GroupByType.PAYEE:
        return this.aggregateByPayee(
          transactions,
          metric,
          config,
          payeeMap,
          conv,
        );
      case GroupByType.YEAR:
        return this.aggregateByTime(transactions, metric, config, "year", conv);
      case GroupByType.MONTH:
        return this.aggregateByTime(
          transactions,
          metric,
          config,
          "month",
          conv,
        );
      case GroupByType.WEEK:
        return this.aggregateByTime(transactions, metric, config, "week", conv);
      case GroupByType.DAY:
        return this.aggregateByTime(transactions, metric, config, "day", conv);
      default:
        return this.aggregateNoGrouping(transactions, metric, config, conv);
    }
  }

  /**
   * A group's figure. Under a transfer measure a group a part was left out of
   * for want of a rate says so (`incomplete`): a net missing a side is never
   * shown as the net, so its value is withheld and its known part named, and
   * a group none of whose parts converted is unknown under every measure
   * (docs/specs/transfer-categories.md section 10, INV-DISPLAY-002).
   */
  private groupFigure(
    data: NetGroup,
    metric: MetricType,
    conv: RowConverter,
    config: ReportConfig,
  ): Pick<AggregatedDataPoint, "value" | "incomplete" | "knownValue"> {
    const value = metricValue(data.agg, data.count, metric, conv.places);
    if (!config.transferMeasure || !data.incomplete) return { value };
    const withheld =
      data.known === false ||
      (config.transferMeasure === TransferMeasure.NET &&
        metric !== MetricType.COUNT);
    // A group none of whose parts converted has no known part to name: an
    // empty aggregate's 0 is not one.
    if (data.known === false) return { value: null, incomplete: true };
    return withheld
      ? { value: null, knownValue: value, incomplete: true }
      : { value, incomplete: true };
  }

  private formatCategoryLabel(
    category: Category | null | undefined,
  ): string | undefined {
    if (!category) return undefined;
    if (category.parent) return `${category.parent.name}: ${category.name}`;
    return category.name;
  }

  // A split line sits under its own tags plus the parent's, the same merge
  // `aggregateByTag` applies when it groups lines by tag.
  private formatLineTags(
    tx: Transaction,
    splitTags?: Tag[],
  ): string | undefined {
    const tags = [...(tx.tags || [])];
    for (const tag of splitTags ?? []) {
      if (!tags.some((t) => t.id === tag.id)) tags.push(tag);
    }
    if (tags.length === 0) return undefined;
    return tags.map((tag) => tag.name).join(", ");
  }

  private aggregateNoGrouping(
    transactions: Transaction[],
    metric: MetricType,
    config: ReportConfig,
    conv: RowConverter,
  ): ReportRow[] {
    // For NONE metric, return individual transactions as data points
    if (metric === MetricType.NONE) {
      const result: ReportRow[] = [];
      // Preserve each posting's sign in the reporting, account and original currencies.
      for (const tx of transactions) {
        // A blank-payee transfer leg reads "Transfer to/from <account>"
        // resolved from its (same-owner) linked leg, exactly as the register
        // shows it (issue #1214). Only that fallback is new: a stored payee
        // (or, for the label, the description) still wins as before.
        const transferLabel =
          !tx.payeeName &&
          !tx.payee?.name &&
          tx.isTransfer &&
          tx.linkedTransaction?.account?.name
            ? transferPayeeLabel(tx.amount, tx.linkedTransaction.account.name)
            : undefined;
        if (tx.isSplit && tx.splits && tx.splits.length > 0) {
          // Only the lines that are ordinary cash: an embedded investment line
          // is the trade's own cash side, not a row of this report.
          for (const split of ordinarySplitLines(tx)) {
            const accountAmount = Number(split.amount);
            // A line with no rate stays listed, its converted value unknown,
            // so it can still be matched against a statement (issue #2342).
            const value = conv.convert(accountAmount, tx, split);
            result.push({
              // The headline folds the unrounded conversion (rule 2); the
              // row shows it rounded once, at the currency's places.
              sum: sumOf(value),
              point: {
                id: tx.id,
                label:
                  split.memo ||
                  tx.payeeName ||
                  transferLabel ||
                  tx.description ||
                  "Transaction",
                value: conversionFigureOrNull(value, conv.places),
                count: 1,
                // Transaction-specific fields
                date: tx.transactionDate,
                payee: tx.payeeName || tx.payee?.name || transferLabel,
                description: tx.description || undefined,
                memo: split.memo || undefined,
                category: this.formatCategoryLabel(split.category),
                account: tx.account?.name || undefined,
                tags: this.formatLineTags(tx, split.tags),
                accountAmount,
                accountCurrency: tx.currencyCode,
              },
            });
          }
        } else {
          const accountAmount = Number(tx.amount);
          const value = conv.convert(accountAmount, tx);
          // A listed row with no rate is in no total, so not counted either.
          if (value !== null && tx.amountIsProvisional === true) {
            conv.provisionalRows.add(tx.id);
          }
          result.push({
            sum: sumOf(value),
            point: {
              id: tx.id,
              label:
                tx.payeeName ||
                transferLabel ||
                tx.description ||
                "Transaction",
              value: conversionFigureOrNull(value, conv.places),
              count: 1,
              // Transaction-specific fields
              date: tx.transactionDate,
              payee: tx.payeeName || tx.payee?.name || transferLabel,
              description: tx.description || undefined,
              memo: undefined, // Transactions don't have memo, only splits do
              category: this.formatCategoryLabel(tx.category),
              account: tx.account?.name || undefined,
              tags: this.formatLineTags(tx),
              accountAmount,
              accountCurrency: tx.currencyCode,
              // Only a row entered in a foreign currency has one; it is stored
              // with the amount's sign, so it is signed as the amount is. A split
              // line has none: only the whole transaction was entered in it.
              ...(tx.originalAmount !== null &&
              tx.originalAmount !== undefined &&
              tx.originalCurrencyCode
                ? {
                    originalAmount: Number(tx.originalAmount),
                    originalCurrency: tx.originalCurrencyCode,
                  }
                : {}),
            },
          });
        }
      }

      // A one-direction list's rows are shares of their own sum, divided here
      // from the unrounded conversions: two 1.2474 rows read 1.25 each under a
      // 2.49 headline and are 50% each, never 1.25 / 2.49 (rule 8, issue
      // #2413). A signed (BOTH) list is no share of its net and gets none; a
      // row with no rate has no share, and the whole is what converted.
      if (config.direction === DirectionFilter.BOTH) return result;
      const whole = mergedSum(result);
      return result.map((row) =>
        row.sum === null
          ? row
          : {
              ...row,
              point: {
                ...row.point,
                percentage:
                  whole.sign === 0
                    ? 0
                    : (row.sum.unroundedSubtotal / whole.unroundedSubtotal) *
                      100,
              },
            },
      );
    }

    // For other metrics, aggregate into a single total
    const cells = createNetCells(
      config.direction,
      metric,
      conv.onGroupExclusion,
      this.inAFigure(conv),
      !!config.transferMeasure,
    );
    for (const tx of transactions) {
      for (const line of netLinesOf(tx, false, !!config.transferMeasure)) {
        cells.add("total", line, conv.convertLine(line, tx));
      }
    }

    const bucket = cells.settle().get("total");
    // A transfer measure keeps a total none of whose parts converted, marked
    // incomplete, as a grouped report keeps the group (section 10).
    if (!bucket || (bucket.count === 0 && !bucket.incomplete)) return [];

    return [
      {
        point: {
          id: "total",
          label: "Total",
          ...this.groupFigure(bucket, metric, conv, config),
          percentage: isSignedMoney(config.direction, metric) ? undefined : 100,
          count: bucket.count,
        },
        sum: bucket.agg,
      },
    ];
  }

  /**
   * By category, or, given `groups`, by each category's effective group
   * (GroupByType.CATEGORY_GROUP). One code path: a line is added to its own
   * category's cell either way, and only the key of the group the cell sits in
   * differs, so each category settles exactly as the CATEGORY report settles
   * it (its signed net, its own FX eligibility) and a group's figure is the
   * sum of its categories' figures. A group counts the lines of its
   * categories, as a category counts its own.
   */
  private aggregateByCategory(
    transactions: Transaction[],
    metric: MetricType,
    config: ReportConfig,
    categoryMap: Map<string, Category>,
    conv: RowConverter,
    groups?: CategoryGroupScope,
  ): ReportRow[] {
    // A budget plans categories, never groups: a group's variance is read as
    // a payee's or a month's is.
    const budgetVariance = metric === MetricType.BUDGET_VARIANCE && !groups;
    const cells = createNetCells(
      config.direction,
      metric,
      conv.onGroupExclusion,
      this.inAFigure(conv),
      !!config.transferMeasure || budgetVariance,
    );
    // An embedded investment line carries no category by definition, so
    // `netLinesOf` leaves it out: counting it here filed a securities purchase
    // under "Uncategorized" spending (re-audit F-CUSTOM-001).
    for (const tx of transactions) {
      for (const line of netLinesOf(tx, true, !!config.transferMeasure)) {
        const key = groups ? groups.keyOf(line.category) : line.category;
        cells.add(key, line, conv.convertLine(line, tx));
      }
    }
    const dataMap = cells.settle(
      budgetVariance
        ? (id) => {
            const type = categoryTypeOfOrUndefined(categoryMap.get(id));
            return type === undefined ? undefined : type === "income";
          }
        : undefined,
    );

    // Shares of what converted: an excluded row is in no group's sum and in no
    // percentage, the same rule Spending by Category follows.
    const whole = shareDenominator(dataMap, config);

    const result: ReportRow[] = [];
    for (const [key, data] of dataMap) {
      // Keep a category with unpriced spending distinct from a budget with no activity.
      const actualIncomplete = budgetVariance && data.incomplete;
      const { label, color } = groups
        ? { label: this.categoryGroupLabel(key, groups), color: undefined }
        : this.categoryRowLabel(key, categoryMap, config);
      result.push({
        point: {
          id: key,
          label,
          ...(actualIncomplete
            ? { value: null, incomplete: true as const }
            : this.groupFigure(data, metric, conv, config)),
          color,
          percentage:
            actualIncomplete || !whole ? undefined : shareOf(data.agg, whole),
          count: data.count,
        },
        sum: actualIncomplete ? null : data.agg,
      });
    }

    return byValueDescending(result);
  }

  /**
   * A CATEGORY_GROUP row's label: the group's name, or "No group", in the
   * request's language, for the lines with none (a group deleted mid-run has
   * no name either). The row's id stays `none`, which the client maps.
   */
  private categoryGroupLabel(key: string, groups: CategoryGroupScope): string {
    const name = key === NO_CATEGORY_GROUP ? null : groups.nameOf(key);
    return (
      name ?? tr("categories.reportLabels.noGroup", NO_CATEGORY_GROUP_LABEL)
    );
  }

  /** A CATEGORY row's label and colour. */
  private categoryRowLabel(
    categoryId: string,
    categoryMap: Map<string, Category>,
    config: ReportConfig,
  ): Pick<AggregatedDataPoint, "label" | "color"> {
    const category = categoryMap.get(categoryId);
    const parent = category?.parentId
      ? categoryMap.get(category.parentId)
      : null;
    const label = category
      ? parent
        ? `${parent.name}: ${category.name}`
        : category.name
      : config.transferMeasure
        ? // Legs holding no category, never ordinary uncategorized rows.
          "No category"
        : "Uncategorized";
    return { label, color: category?.color || undefined };
  }

  private aggregateByPayee(
    transactions: Transaction[],
    metric: MetricType,
    config: ReportConfig,
    payeeMap: Map<string, Payee>,
    conv: RowConverter,
  ): ReportRow[] {
    const cells = createNetCells(
      config.direction,
      metric,
      conv.onGroupExclusion,
      this.inAFigure(conv),
      !!config.transferMeasure,
    );
    const payeeNames = new Map<string, string>();

    for (const tx of transactions) {
      // `tx.amount` on a split parent is the sum of EVERY line, so a payee's
      // cells are read per ordinary line; a parent with none adds nothing.
      const lines = netLinesOf(tx, false, !!config.transferMeasure);
      if (lines.length === 0) continue;
      const groupKey =
        tx.payeeId ?? (tx.payeeName ? `name:${tx.payeeName}` : "unknown");
      for (const line of lines) {
        cells.add(groupKey, line, conv.convertLine(line, tx));
      }
      if (!payeeNames.has(groupKey) && tx.payeeName) {
        payeeNames.set(groupKey, tx.payeeName);
      }
    }
    const dataMap = cells.settle();

    // Shares of what converted: an excluded row is in no group's sum and in no
    // percentage, the same rule Spending by Category follows.
    const whole = shareDenominator(dataMap, config);

    const result: ReportRow[] = [];
    for (const [groupKey, data] of dataMap) {
      const payee = payeeMap.get(groupKey);
      result.push({
        point: {
          id: groupKey,
          label: payee?.name || payeeNames.get(groupKey) || "Unknown",
          ...this.groupFigure(data, metric, conv, config),
          percentage: whole && shareOf(data.agg, whole),
          count: data.count,
        },
        sum: data.agg,
      });
    }

    return byValueDescending(result);
  }

  private aggregateByTag(
    transactions: Transaction[],
    config: ReportConfig,
    conv: RowConverter,
  ): ReportRow[] {
    const metric = config.metric;
    const cells = createNetCells(
      config.direction,
      metric,
      conv.onGroupExclusion,
      this.inAFigure(conv),
      !!config.transferMeasure,
    );
    const tagInfo = new Map<string, { tagName: string; color?: string }>();

    for (const tx of transactions) {
      const lines = netLinesOf(tx, false, !!config.transferMeasure);
      if (lines.length === 0) continue;
      // Converted once per line, so a row under several tags records one gap.
      const converted = lines.map((line) => ({
        line,
        value: conv.convertLine(line, tx),
      }));
      // A line sits under its own tags plus the parent's, never under a tag
      // that only a sibling line carries. `netLinesOf` maps `ordinarySplitLines`
      // in order for a split parent, so the index pairs a line with its split.
      const splitLines =
        tx.isSplit && tx.splits ? ordinarySplitLines(tx) : undefined;
      for (const [index, { line, value }] of converted.entries()) {
        const lineTags = [...(tx.tags || [])];
        for (const tag of splitLines?.[index]?.tags ?? []) {
          if (!lineTags.some((t) => t.id === tag.id)) lineTags.push(tag);
        }
        const groups =
          lineTags.length === 0
            ? ["untagged"]
            : lineTags.map((tag) => {
                if (!tagInfo.has(tag.id)) {
                  tagInfo.set(tag.id, {
                    tagName: tag.name,
                    color: tag.color ?? undefined,
                  });
                }
                return tag.id;
              });
        for (const group of groups) cells.add(group, line, value);
      }
    }
    const dataMap = cells.settle();

    // Shares of what converted: an excluded row is in no group's sum and in no
    // percentage, the same rule Spending by Category follows.
    const whole = shareDenominator(dataMap, config);

    const result: ReportRow[] = [];
    for (const [tagId, data] of dataMap) {
      const info = tagInfo.get(tagId);
      result.push({
        point: {
          id: tagId,
          label: info?.tagName ?? "Untagged",
          ...this.groupFigure(data, metric, conv, config),
          color: info?.color,
          percentage: whole && shareOf(data.agg, whole),
          count: data.count,
        },
        sum: data.agg,
      });
    }

    return byValueDescending(result);
  }

  private aggregateByTime(
    transactions: Transaction[],
    metric: MetricType,
    config: ReportConfig,
    period: "year" | "month" | "week" | "day",
    conv: RowConverter,
  ): ReportRow[] {
    const cells = createNetCells(
      config.direction,
      metric,
      conv.onGroupExclusion,
      this.inAFigure(conv),
      !!config.transferMeasure,
    );
    const labels = new Map<string, string>();

    for (const tx of transactions) {
      const lines = netLinesOf(tx, false, !!config.transferMeasure);
      if (lines.length === 0) continue;
      const date = parseISO(tx.transactionDate);
      let key: string;
      let label: string;

      switch (period) {
        case "year":
          key = format(startOfYear(date), "yyyy");
          label = format(date, "yyyy");
          break;
        case "month":
          key = format(startOfMonth(date), "yyyy-MM");
          label = format(date, "MMM yyyy");
          break;
        case "week":
          key = format(startOfWeek(date), "yyyy-MM-dd");
          label = `Week of ${format(startOfWeek(date), "MMM d")}`;
          break;
        case "day":
          key = format(startOfDay(date), "yyyy-MM-dd");
          label = format(date, "MMM d, yyyy");
          break;
      }

      labels.set(key, label);
      for (const line of lines) {
        cells.add(key, line, conv.convertLine(line, tx));
      }
    }
    const dataMap = cells.settle();

    const result: ReportRow[] = [];
    for (const [key, data] of dataMap) {
      result.push({
        point: {
          id: key,
          label: labels.get(key) ?? key,
          ...this.groupFigure(data, metric, conv, config),
          count: data.count,
        },
        sum: data.agg,
      });
    }

    // Sort by date key for time-based groupings
    return result.sort((a, b) => a.point.id!.localeCompare(b.point.id!));
  }

  private async budgetIncomeForWindow(
    userId: string,
    budget: Budget,
    startDate: string,
    endDate: string,
  ) {
    const incomeLines = budget.categories.filter((line) => line.isIncome);
    const spending = await withScopedDb(this.dataSource, (m) =>
      queryCategorySpending(
        m.getRepository(Transaction),
        m.getRepository(TransactionSplit),
        userId,
        incomeLines,
        startDate,
        endDate,
        budget.id,
      ),
    );
    return {
      income: resolveBudgetIncome(incomeLines, spending),
      provisionalRowIds: spending.provisionalRowIds,
      ...resolveBudgetIncomeCompleteness(incomeLines, spending),
    };
  }

  private async enrichWithBudgetVariance(
    userId: string,
    rows: ReportRow[],
    startDate: string,
    endDate: string,
    categoryMap: Map<string, Category>,
    conv: RowConverter,
    { config, filters }: Pick<CustomReport, "config" | "filters">,
    /** Whether a LIVE group filter applies (`categoryGroupFilterOf`). */
    groupFiltered: boolean,
  ): Promise<ReportRow[]> {
    try {
      const budgets = await this.budgetsService.findAll(userId);
      const activeBudget = budgets.find((b) => b.isActive) || budgets[0];
      if (!activeBudget) return rows;

      const budget = await this.budgetsService.findOne(userId, activeBudget.id);
      // A line that includes its subcategories is set against the rows of
      // the descendants it owns as well (INV-BUDGET-004): fold them into its
      // row first, as the budget page counts them.
      const inScope = new Set(filters?.categoryIds ?? []);
      const { rows: data, uncovered } = this.foldBudgetLineRows(
        rows,
        budget,
        categoryMap,
        conv,
        inScope,
      );
      // Linked allocations already use income for the whole report window.
      const linked = budget.incomeLinked
        ? await this.budgetIncomeForWindow(userId, budget, startDate, endDate)
        : undefined;
      const months = windowMonthFraction(startDate, endDate);
      // Budget amounts are per budget period: a month, a year, or a pay period
      // (cadence from the budget's `payFrequency`, monthly when unset).
      const periodsInWindow =
        budget.budgetType === BudgetType.ANNUAL
          ? months / 12
          : budget.budgetType === BudgetType.PAY_PERIOD
            ? (budgetPayPeriodsPerYear(budget.config) * months) / 12
            : months;
      // In the reporting currency at the rate on the window's last day: a plan
      // has no date of its own, and the actuals it is set against are each
      // converted at theirs. A budget currency with no rate leaves its
      // categories with unknown variances and records the gap in the report.
      const budgetBasis = transactionRateBasis(
        { currencyCode: budget.currencyCode, transactionDate: endDate },
        conv.currency,
      );
      const convertBudget = await this.currencyService.buildConverter(
        [budgetBasis],
        conv.currency,
      );
      const budgetMap = new Map<string, FxConversion | null>();
      const narrowed =
        config.direction !== DirectionFilter.BOTH ||
        (filters?.accountIds?.length ?? 0) > 0 ||
        (filters?.payeeIds?.length ?? 0) > 0 ||
        !!filters?.searchText ||
        filterGroupsNarrow(filters?.filterGroups) ||
        groupFiltered;
      const seen = new Set(data.map((row) => row.point.id));
      let includesLinkedIncome = false;
      for (const bc of budget.categories || []) {
        if (
          bc.categoryId &&
          !bc.isIncome &&
          config.categoryType !== ReportCategoryType.INCOME &&
          config.categoryType !== ReportCategoryType.UNCATEGORIZED &&
          (!narrowed || seen.has(bc.categoryId)) &&
          (!inScope.size || inScope.has(bc.categoryId)) &&
          // A category filter that leaves out part of what the line counts
          // would set its whole plan against part of its actual.
          !uncovered.has(bc.categoryId)
        ) {
          if (linked && !linked.complete && Number(bc.amount) !== 0) {
            budgetMap.set(bc.categoryId, null);
            for (const pair of linked.missingRatePairs) {
              conv.budgetIncomeMissingRatePairs.add(pair);
              const source =
                budget.currencyCode === conv.currency
                  ? pair.split("->")[0]
                  : undefined;
              conv.gaps.record(source, `budget:${bc.categoryId}`);
            }
            continue;
          }
          // A monthly budget plans each month of the window at that month's
          // plan (INV-BUDGET-007), weighted like `windowMonthFraction`.
          const amount = linked
            ? resolveBudgetLineBudgeted(bc, budget, linked.income, startDate)
            : budget.budgetType === BudgetType.MONTHLY
              ? linePlanOverWindow(bc, startDate, endDate)
              : Number(bc.amount) * periodsInWindow;
          // Zero converts to zero at any rate, so it records no gap.
          const converted =
            amount === 0
              ? FxConversion.identity(0)
              : convertBudget(amount, budgetBasis);
          if (converted === null) {
            conv.gaps.record(budget.currencyCode);
          } else if (linked && Number(bc.amount) !== 0) {
            includesLinkedIncome = true;
          }
          if (budgetMap.get(bc.categoryId) !== null)
            budgetMap.set(bc.categoryId, converted);
        }
      }

      if (includesLinkedIncome && linked?.provisionalRowIds) {
        for (const id of linked.provisionalRowIds) conv.provisionalRows.add(id);
      }

      // The variance is the actual's unrounded sum less the plan, rounded
      // once, so the headline folds the same figure the row shows (rule 2).
      const enriched = data.map((row): ReportRow => {
        const { point, sum } = row;
        const id = point.id || "";
        const planned = budgetMap.get(id);
        if (planned === null) {
          // Preserve an independently valued actual while the plan is unpriced.
          return {
            point: {
              ...point,
              actual: point.value ?? undefined,
              value: null,
              incomplete: true,
              percentage: undefined,
            },
            sum: null,
          };
        }
        const budgeted = planned ?? FxConversion.identity(0);
        if (point.value === null || sum === null) {
          return {
            point: {
              ...point,
              budgeted: conversionFigure(budgeted, conv.places),
            },
            sum: null,
          };
        }
        const variance = new FxAggregate();
        variance.merge(sum);
        variance.addConverted(budgeted.negated());
        return {
          point: {
            ...point,
            value: variance.knownSubtotalAt(conv.places),
            budgeted: conversionFigure(budgeted, conv.places),
            actual: point.value,
          },
          sum: variance,
        };
      });

      // A budgeted category with no spending is a full under-spend, not absent.
      // Only where nothing but the category filter narrowed the rows: under an
      // account, payee, search or advanced-group filter a zero means "filtered
      // out", not "unspent", and would enter the headline as an invented gap.
      const zeroShare = data.every(
        ({ point }) => point.percentage !== undefined,
      )
        ? 0
        : undefined;
      for (const [categoryId, budgeted] of budgetMap) {
        const category = categoryMap.get(categoryId);
        if (seen.has(categoryId) || !category) continue;
        const sum = budgeted === null ? null : new FxAggregate();
        if (budgeted !== null) sum?.addConverted(budgeted.negated());
        enriched.push({
          point: {
            id: categoryId,
            label: this.formatCategoryLabel(
              category.parentId
                ? {
                    ...category,
                    parent: categoryMap.get(category.parentId) ?? null,
                  }
                : category,
            ) as string,
            value: sum?.knownSubtotalAt(conv.places) ?? null,
            incomplete: budgeted === null ? true : undefined,
            color: category.color || undefined,
            percentage: budgeted === null ? undefined : zeroShare,
            count: 0,
            budgeted:
              budgeted === null
                ? undefined
                : conversionFigure(budgeted, conv.places),
            actual: 0,
          },
          sum,
        });
      }
      return enriched;
    } catch {
      return rows;
    }
  }

  /**
   * `foldOwnedCategoryRows` for the expense lines of `budget`. Under a
   * category filter (`inScope`, not widened to descendants) a line is folded
   * only when the filter holds it and every descendant it owns; the lines it
   * does not cover whole come back in `uncovered`, to be left unbudgeted, and
   * their subcategories' rows stay their own.
   */
  private foldBudgetLineRows(
    rows: ReportRow[],
    budget: Budget,
    categoryMap: Map<string, Category>,
    conv: RowConverter,
    inScope: ReadonlySet<string>,
  ): { rows: ReportRow[]; uncovered: Set<string> } {
    const lines = (budget.categories ?? []).filter(
      (bc) => bc.categoryId !== null,
    );
    const expenseLineIds = new Set(
      lines.filter((bc) => !bc.isIncome).map((bc) => bc.categoryId as string),
    );
    const owners = budgetCategoryOwners(
      lines.map((bc) => bc.categoryId as string),
      lines
        .filter((bc) => bc.includeSubcategories)
        .map((bc) => bc.categoryId as string),
      [...categoryMap.values()].map((c) => ({
        id: c.id,
        parentId: c.parentId,
      })),
    );
    const uncovered = new Set<string>();
    if (inScope.size > 0) {
      for (const [id, owner] of owners) {
        if (!inScope.has(id) || !inScope.has(owner)) uncovered.add(owner);
      }
    }
    const expenseOwners = new Map(
      [...owners].filter(
        ([, owner]) => expenseLineIds.has(owner) && !uncovered.has(owner),
      ),
    );
    const folded = foldOwnedCategoryRows(
      rows,
      expenseOwners,
      conv.places,
      (id) => {
        const category = categoryMap.get(id);
        if (!category) return { label: id };
        return {
          label: this.formatCategoryLabel(
            category.parentId
              ? {
                  ...category,
                  parent: categoryMap.get(category.parentId) ?? null,
                }
              : category,
          ) as string,
          color: category.color || undefined,
        };
      },
    );
    return { rows: folded, uncovered };
  }

  /** The headline figures (`summarizeRows`), complete unless a row was left out. */
  private calculateSummary(
    rows: ReportRow[],
    conv: RowConverter,
    metric: MetricType,
    truncated: boolean,
  ): ReportSummary {
    const uniquePopulation = conv.population
      ? (conv.population.settle().get("total") ?? {
          agg: new FxAggregate(),
          count: 0,
        })
      : undefined;
    // A listed row with no rate counts as listed but adds to no sum; its gap
    // is already in `gaps`, so the total is withheld.
    const complete =
      !truncated && (this.keepsUnconverted(metric) || conv.gaps.isComplete);
    return {
      ...summarizeRows(rows, metric, complete, conv.places, uniquePopulation),
      provisionalCount: this.provisionalCount(conv, metric),
    };
  }

  private sortData(
    rows: ReportRow[],
    sortBy: TableColumn,
    sortDirection: SortDirection,
  ): ReportRow[] {
    const multiplier = sortDirection === SortDirection.ASC ? 1 : -1;

    return [...rows].sort(({ point: a }, { point: b }) => {
      switch (sortBy) {
        case TableColumn.LABEL:
          return multiplier * a.label.localeCompare(b.label);
        // A row with no rate has no value to rank: it sorts after every row
        // that has one, in either direction.
        case TableColumn.VALUE:
          if (a.value === null || b.value === null)
            return Number(a.value === null) - Number(b.value === null);
          return multiplier * (a.value - b.value);
        case TableColumn.COUNT:
          return multiplier * ((a.count || 0) - (b.count || 0));
        case TableColumn.PERCENTAGE:
          return multiplier * ((a.percentage || 0) - (b.percentage || 0));
        // Transaction-specific columns
        case TableColumn.DATE:
          return multiplier * (a.date || "").localeCompare(b.date || "");
        case TableColumn.PAYEE:
          return multiplier * (a.payee || "").localeCompare(b.payee || "");
        case TableColumn.DESCRIPTION:
          return (
            multiplier *
            (a.description || "").localeCompare(b.description || "")
          );
        case TableColumn.MEMO:
          return multiplier * (a.memo || "").localeCompare(b.memo || "");
        case TableColumn.CATEGORY:
          return (
            multiplier * (a.category || "").localeCompare(b.category || "")
          );
        case TableColumn.ACCOUNT:
          return multiplier * (a.account || "").localeCompare(b.account || "");
        case TableColumn.TAG:
          return multiplier * (a.tags || "").localeCompare(b.tags || "");
        // Amounts in different currencies do not compare: rows are ordered by
        // currency first and by amount within one.
        case TableColumn.ACCOUNT_AMOUNT:
          return (
            multiplier *
            ((a.accountCurrency || "").localeCompare(b.accountCurrency || "") ||
              (a.accountAmount || 0) - (b.accountAmount || 0))
          );
        case TableColumn.ORIGINAL_AMOUNT:
          return (
            multiplier *
            ((a.originalCurrency || "").localeCompare(
              b.originalCurrency || "",
            ) || (a.originalAmount || 0) - (b.originalAmount || 0))
          );
        default:
          return 0;
      }
    });
  }
}

/**
 * Whether advanced filter groups leave out any row. A group matches every row
 * when it has no conditions but unfinished tag patterns (no rule with a term),
 * or when one of its ORed conditions is "every payee but none" (an exclude
 * condition with no payees), the FilterBuilder's "All payees".
 */
export function filterGroupsNarrow(
  groups: ReadonlyArray<FilterGroup> | undefined,
): boolean {
  return (groups ?? []).some(
    (group) =>
      // An unfinished tag pattern adds no condition.
      (group.conditions ?? []).some(
        (condition) => !isUnfinishedTagPattern(condition),
      ) &&
      !group.conditions.some(
        (condition) =>
          condition.field === "payee" &&
          condition.exclude === true &&
          (Array.isArray(condition.value)
            ? condition.value
            : [condition.value]
          ).filter(Boolean).length === 0,
      ),
  );
}
