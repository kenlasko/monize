import { transferRateReader } from "../built-in-reports/transfer-rate-sql";
import { withDelegateContext } from "../common/db/with-context";
import { DataSource } from "typeorm";
import { getActiveScopedManager } from "../common/db/scoped-db";
import {
  createScopedDbMocks,
  DataSourceMock,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";
import { BudgetPeriodRecalcService } from "./budget-period-recalc.service";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/**
 * When `settle` runs and what it does when it cannot. What it writes is covered
 * against PostgreSQL (test/integration/budget-closed-period-recalc) and by
 * `budget-period-restate.util.spec.ts`.
 */
const USER = "11111111-1111-4111-8111-111111111111";
const DELEGATE = "22222222-2222-4222-8222-222222222222";

describe("BudgetPeriodRecalcService", () => {
  let manager: ManagerMock;
  let dataSource: DataSourceMock;
  let service: BudgetPeriodRecalcService;
  let logged: jest.SpyInstance;

  beforeEach(() => {
    ({ manager, dataSource } = createScopedDbMocks());
    service = new BudgetPeriodRecalcService(
      dataSource as unknown as DataSource,
    );
    logged = jest.spyOn(service["logger"], "error").mockImplementation();
  });

  const statements = () =>
    manager.query.mock.calls.map(([sql]) => (sql as string).trim());

  it("costs one read when no month is marked", async () => {
    manager.query.mockResolvedValue([]);

    expect(await service.settle(USER)).toBe(false);

    expect(statements()).toHaveLength(1);
    expect(statements()[0]).toMatch(/^SELECT 1 FROM budget_ledger_changes/);
  });

  it("locks the budgets before it takes the marks", async () => {
    manager.query.mockImplementation(async (sql: string) =>
      sql.startsWith("SELECT 1") ? [{}] : [],
    );

    expect(service.version).toBe(0);
    expect(await service.settle(USER)).toBe(true);
    expect(service.version).toBe(1);

    expect(statements()[1]).toMatch(/FROM budgets .* FOR NO KEY UPDATE$/);
    expect(statements()[2]).toMatch(/^DELETE FROM budget_ledger_changes/);
    // The marks are taken and the figures written in the one transaction.
    expect(dataSource.transaction).toHaveBeenCalledTimes(2);
  });

  it("logs a failure and lets the reader carry on", async () => {
    manager.query.mockImplementation(async (sql: string) => {
      if (sql.startsWith("SELECT 1")) return [{}];
      throw new Error("deadlock detected");
    });

    expect(await service.settle(USER)).toBe(false);

    expect(service.version).toBe(0);
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining(USER),
      expect.stringContaining("deadlock detected"),
    );
  });

  it("leaves the marks alone inside a caller's transaction", async () => {
    (getActiveScopedManager as jest.Mock).mockReturnValueOnce(manager);

    expect(await service.settle(USER)).toBe(false);

    expect(manager.query).not.toHaveBeenCalled();
  });

  it("reads as the owner when a delegate opens the budget", async () => {
    const readers: unknown[] = [];
    manager.query.mockImplementation(async (sql: string) => {
      // `transferRateReader`: a delegate's id here is the market rate.
      readers.push(transferRateReader());
      return sql.startsWith("SELECT 1") ? [{}] : [];
    });

    await withDelegateContext(USER, DELEGATE, () => service.settle(USER));

    expect(new Set(readers)).toEqual(new Set([USER]));
  });
});
