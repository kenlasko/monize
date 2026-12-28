import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { ReportCurrencyService } from "@/built-in-reports/report-currency.service";
import { ReportsService } from "@/reports/reports.service";
import {
  CustomReport,
  DirectionFilter,
  FilterGroup,
  GroupByType,
  MetricType,
  ReportViewType,
  TimeframeType,
} from "@/reports/entities/custom-report.entity";
import type { TagMatchRule } from "@/tags/tag-name-match.util";
import {
  Transaction,
  TransactionStatus,
} from "@/transactions/entities/transaction.entity";
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
import { withUserContext } from "@/common/db/with-context";
import {
  createIntegrationModule,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

/**
 * A custom report filter that chooses tags by a pattern on their names
 * (issue #3059), against PostgreSQL. The pattern is read each time the report
 * runs, so a tag created after the report was saved is included; a pattern no
 * tag fits matches no row; an unfinished pattern is no condition.
 */
describe("custom report: tag pattern filter (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let reports: ReportsService;
  let userId: string;
  let accountId: string;
  let categoryId: string;

  beforeAll(async () => {
    module = await createIntegrationModule([]);
    dataSource = module.get(DataSource);
    const currency = new ReportCurrencyService(dataSource, {
      getRateIndex: async () => new Map(),
    } as never);
    reports = new ReportsService(
      dataSource,
      {} as never,
      { record: jest.fn() } as never,
      currency,
      { getRealizedGains: async () => [] } as never,
    );
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "custom_reports",
      "transaction_splits",
      "transactions",
      "accounts",
      "categories",
      "payees",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;
    accountId = (
      await createTestAccount(dataSource, userId, {
        name: "Chequing",
        currencyCode: "USD",
      })
    ).id;
    categoryId = (
      await createTestCategory(dataSource, userId, { name: "Travel" })
    ).id;
  });

  async function createTag(name: string): Promise<string> {
    const [row]: Array<{ id: string }> = await dataSource.query(
      "INSERT INTO tags (user_id, name) VALUES ($1, $2) RETURNING id",
      [userId, name],
    );
    return row.id;
  }

  /** One transaction of `amount` carrying `tagIds`. */
  async function spend(amount: number, tagIds: string[]): Promise<string> {
    const tx = await dataSource.manager.save(
      dataSource.manager.create(Transaction, {
        userId,
        accountId,
        categoryId,
        transactionDate: "2026-03-10",
        amount,
        currencyCode: "USD",
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        isTransfer: false,
      } as Partial<Transaction>),
    );
    for (const tagId of tagIds) {
      await dataSource.query(
        "INSERT INTO transaction_tags (transaction_id, tag_id) VALUES ($1, $2)",
        [tx.id, tagId],
      );
    }
    return tx.id;
  }

  async function saveReport(filterGroups: FilterGroup[]) {
    return dataSource.manager.save(
      dataSource.manager.create(CustomReport, {
        userId,
        name: "Projects",
        viewType: ReportViewType.TABLE,
        timeframeType: TimeframeType.CUSTOM,
        groupBy: GroupByType.TAG,
        filters: { filterGroups },
        config: {
          metric: MetricType.TOTAL_AMOUNT,
          includeTransfers: false,
          direction: DirectionFilter.BOTH,
          customStartDate: "2026-03-01",
          customEndDate: "2026-03-31",
        },
      } as Partial<CustomReport>),
    );
  }

  const pattern = (...tagRules: TagMatchRule[]) => ({
    field: "tagPattern" as const,
    value: "",
    tagRules,
  });
  const holidays = pattern(
    { part: "key", op: "equals", term: "Projects" },
    { part: "value", op: "wildcard", term: "*/??" },
  );

  function execute(reportId: string) {
    return withUserContext(userId, () => reports.execute(userId, reportId));
  }

  async function seed() {
    const ids = {
      rome: await createTag("Projects:Rome/23"),
      london: await createTag("Projects:London/24"),
      draft: await createTag("Projects:Draft"),
      car: await createTag("Vehicles:Car/25"),
      plain: await createTag("Rome/23"),
    };
    await spend(-10, [ids.rome]);
    await spend(-20, [ids.london]);
    await spend(-40, [ids.draft]);
    await spend(-80, [ids.car]);
    await spend(-160, [ids.plain]);
    return ids;
  }

  it("reads the tags a key and value pattern fits, and a tag created after the report was saved", async () => {
    await seed();
    const report = await saveReport([{ conditions: [holidays] }]);

    const before = await execute(report.id);
    expect(before.summary.total).toBe(-30);
    expect(before.data.map((row) => row.label).sort()).toEqual([
      "Projects:London/24",
      "Projects:Rome/23",
    ]);

    // A new holiday, tagged after the report was saved: no edit to the report.
    const paris = await createTag("projects:Paris/25");
    await spend(-320, [paris]);

    const after = await execute(report.id);
    expect(after.summary.total).toBe(-350);
    expect(after.data.map((row) => row.label).sort()).toEqual([
      "Projects:London/24",
      "Projects:Rome/23",
      "projects:Paris/25",
    ]);
  });

  it("matches no row when no tag fits, never every row", async () => {
    await seed();
    const report = await saveReport([
      { conditions: [pattern({ part: "name", op: "startsWith", term: "zz" })] },
    ]);
    const result = await execute(report.id);
    expect(result.summary.total).toBe(0);
    expect(result.data).toEqual([]);
  });

  it("treats a pattern with only blank terms as no condition", async () => {
    await seed();
    const report = await saveReport([
      { conditions: [pattern({ part: "name", op: "contains", term: "  " })] },
    ]);
    expect((await execute(report.id)).summary.total).toBe(-310);
  });

  it("ORs a pattern with a tag condition in one group", async () => {
    const ids = await seed();
    const report = await saveReport([
      {
        conditions: [
          pattern({ part: "name", op: "startsWith", term: "vehicles:" }),
          { field: "tag", value: [ids.plain] },
        ],
      },
    ]);
    expect((await execute(report.id)).summary.total).toBe(-240);
  });

  it("ANDs patterns across groups on the same posting", async () => {
    const ids = await seed();
    // Carries a Projects key and a plain "/23" tag: both groups hold for it.
    await spend(-640, [ids.draft, ids.plain]);
    const report = await saveReport([
      {
        conditions: [pattern({ part: "key", op: "equals", term: "projects" })],
      },
      { conditions: [pattern({ part: "name", op: "endsWith", term: "/23" })] },
    ]);
    // Rome/23 (-10) fits both on its own; the -640 fits through two tags.
    expect((await execute(report.id)).summary.total).toBe(-650);
  });

  it("reads a split line's own tag", async () => {
    const london = await createTag("Projects:London/24");
    const parentId = await spend(-100, []);
    await dataSource.manager.update(Transaction, parentId, {
      isSplit: true,
      categoryId: null,
    });
    const [first] = await dataSource.getRepository(TransactionSplit).save([
      { transactionId: parentId, categoryId, amount: -70 },
      { transactionId: parentId, categoryId, amount: -30 },
    ]);
    await dataSource.query(
      "INSERT INTO transaction_split_tags (transaction_split_id, tag_id) VALUES ($1, $2)",
      [first.id, london],
    );
    const report = await saveReport([{ conditions: [holidays] }]);
    expect((await execute(report.id)).summary.total).toBe(-70);
  });
});
