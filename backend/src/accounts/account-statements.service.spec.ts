import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { Test, TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  lockAccountRow,
  lockAccountRowKeyShare,
  lockAccountStatementRow,
} from "../common/db/locks";
import { Currency } from "../currencies/entities/currency.entity";
import { currencyPlacesRepoMock } from "../test-helpers/currency-places-testing";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { AccountStatementsService } from "./account-statements.service";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);
jest.mock("../common/db/locks", () =>
  jest.requireActual("../test-helpers/locks-testing").locksMockModule(),
);

const userId = "user-1";
const accountId = "acc-1";
const statementId = "st-1";

/** A row as the list query returns it. */
const listRow = (overrides: Record<string, unknown> = {}) => ({
  id: statementId,
  account_id: accountId,
  statement_date: "2026-11-30",
  period_start: "2026-10-31",
  statement_balance: "-1234.50000000",
  currency_code: "USD",
  attachment_count: 2,
  created_at: new Date("2026-12-01T00:00:00Z"),
  updated_at: new Date("2026-12-01T00:00:00Z"),
  ...overrides,
});

type Handler = (params: unknown[]) => unknown;

describe("AccountStatementsService", () => {
  let service: AccountStatementsService;
  let query: jest.Mock;
  /** Answers by the first matching fragment of the SQL; unmatched is []. */
  let routes: Array<[string, Handler]>;

  const sqls = (): string[] => query.mock.calls.map((c) => String(c[0]));
  const writes = (): string[] =>
    sqls().filter((s) => /^\s*(INSERT|UPDATE|DELETE)/.test(s));

  beforeEach(async () => {
    const mocks = createScopedDbMocks([
      [Currency, currencyPlacesRepoMock({ BTC: 8 })],
    ]);
    query = mocks.manager.query;
    routes = [];
    query.mockImplementation(async (sql: string, params: unknown[]) => {
      const hit = routes.find(([fragment]) => sql.includes(fragment));
      return hit ? hit[1](params) : [];
    });
    (lockAccountRow as jest.Mock).mockReset().mockResolvedValue(null);
    (lockAccountStatementRow as jest.Mock).mockReset().mockResolvedValue(null);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AccountStatementsService,
        { provide: DataSource, useValue: mocks.dataSource },
      ],
    }).compile();
    service = module.get(AccountStatementsService);
  });

  /** The account is the caller's and is USD (or `code`). */
  const ownAccount = (code = "USD") => {
    (lockAccountRow as jest.Mock).mockResolvedValue({ id: accountId });
    routes.push(
      ["SELECT currency_code FROM accounts", () => [{ currency_code: code }]],
      ["SELECT id FROM accounts WHERE id = $1", () => [{ id: accountId }]],
    );
  };

  /** The statement is the caller's, on `ownAccount`, stored as given. */
  const ownStatement = (stored: { date: string; balance: string | null }) => {
    ownAccount();
    (lockAccountStatementRow as jest.Mock).mockResolvedValue({
      id: statementId,
      accountId,
    });
    routes.push(
      [
        "SELECT account_id FROM account_statements",
        () => [{ account_id: accountId }],
      ],
      [
        "FROM account_statements WHERE id = $1",
        () => [
          { statement_date: stored.date, statement_balance: stored.balance },
        ],
      ],
    );
  };

  describe("list", () => {
    it("maps rows newest first: dates as text, numerics through Number, null balance kept", async () => {
      ownAccount();
      routes.push([
        "LAG(",
        () => [
          listRow(),
          listRow({
            id: "st-0",
            statement_date: "2026-10-31",
            period_start: null,
            statement_balance: null,
            attachment_count: "0",
          }),
        ],
      ]);

      const result = await service.list(userId, accountId);

      expect(result).toEqual([
        {
          id: statementId,
          accountId,
          statementDate: "2026-11-30",
          periodStart: "2026-10-31",
          statementBalance: -1234.5,
          currencyCode: "USD",
          attachmentCount: 2,
          createdAt: new Date("2026-12-01T00:00:00Z"),
          updatedAt: new Date("2026-12-01T00:00:00Z"),
        },
        expect.objectContaining({
          id: "st-0",
          periodStart: null,
          statementBalance: null,
          attachmentCount: 0,
        }),
      ]);
    });

    it("derives periodStart over all the account's statements before the date filter", async () => {
      ownAccount();
      routes.push(["LAG(", () => [listRow()]]);

      await service.list(userId, accountId, "2026-11-30");

      const sql = sqls().find((s) => s.includes("LAG("))!;
      const params = query.mock.calls.find((c) =>
        String(c[0]).includes("LAG("),
      )![1];
      // The window runs in the inner select, over every statement of the
      // account; the date filter applies to its result.
      const inner = sql.indexOf("LAG(");
      const filter = sql.indexOf("s.statement_date = $3::date");
      expect(inner).toBeGreaterThan(-1);
      expect(filter).toBeGreaterThan(inner);
      expect(sql).toMatch(
        /PARTITION BY st\.account_id ORDER BY st\.statement_date/,
      );
      expect(sql).toContain("ORDER BY s.statement_date DESC");
      expect(sql).toContain("ta.original_of_attachment_id IS NULL");
      expect(params).toEqual([accountId, userId, "2026-11-30", null]);
    });

    it("answers 404 for a missing or foreign account", async () => {
      await expect(service.list(userId, accountId)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(sqls().some((s) => s.includes("LAG("))).toBe(false);
    });
  });

  describe("ensure", () => {
    it("creates the statement under the account lock and reports it created", async () => {
      ownAccount();
      routes.push(
        [
          "INSERT INTO account_statements",
          () => [{ id: "st-1", created: true }],
        ],
        ["LAG(", () => [listRow({ period_start: null })]],
      );

      const result = await service.ensure(userId, accountId, {
        statementDate: "2026-11-30",
        statementBalance: -1234.5678,
      });

      expect(result.created).toBe(true);
      expect(result.statement.id).toBe("st-1");
      // FOR UPDATE: every statement route excludes bulkReconcile's KEY SHARE.
      expect(lockAccountRow).toHaveBeenCalledWith(
        expect.anything(),
        accountId,
        userId,
      );
      expect(lockAccountRowKeyShare).not.toHaveBeenCalled();
      const insert = query.mock.calls.find((c) =>
        String(c[0]).includes("INSERT INTO account_statements"),
      )!;
      // Written as given: four places is USD's money precision.
      expect(insert[1]).toEqual([userId, accountId, "2026-11-30", -1234.5678]);
      // The response is read with the row's id, so it carries periodStart.
      const read = query.mock.calls.find((c) => String(c[0]).includes("LAG("))!;
      expect(read[1]).toEqual([accountId, userId, null, "st-1"]);
    });

    it("refuses a balance with more places than the account currency, writing nothing", async () => {
      ownAccount();

      await expect(
        service.ensure(userId, accountId, {
          statementDate: "2026-11-30",
          statementBalance: -1234.56789,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(writes()).toEqual([]);
    });

    it("takes a coin account's balance at eight places and refuses a ninth", async () => {
      ownAccount("BTC");
      routes.push(
        [
          "INSERT INTO account_statements",
          () => [{ id: "st-1", created: true }],
        ],
        ["LAG(", () => [listRow()]],
      );

      await service.ensure(userId, accountId, {
        statementDate: "2026-11-30",
        statementBalance: 0.12345678,
      });
      const insert = query.mock.calls.find((c) =>
        String(c[0]).includes("INSERT INTO account_statements"),
      )!;
      expect(insert[1][3]).toBe(0.12345678);

      query.mockClear();
      await expect(
        service.ensure(userId, accountId, {
          statementDate: "2026-11-30",
          statementBalance: 0.123456789,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(writes()).toEqual([]);
    });

    it("returns the existing row on a repeat, not created", async () => {
      ownAccount();
      routes.push(
        ["INSERT INTO account_statements", () => []],
        ["SELECT id FROM account_statements", () => [{ id: "st-1" }]],
        ["LAG(", () => [listRow()]],
      );

      const result = await service.ensure(userId, accountId, {
        statementDate: "2026-11-30",
      });

      expect(result.created).toBe(false);
      expect(result.statement.id).toBe("st-1");
    });

    it("answers 404 for a foreign account and writes nothing", async () => {
      await expect(
        service.ensure(userId, accountId, { statementDate: "2026-11-30" }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(writes()).toEqual([]);
    });
  });

  describe("update", () => {
    it("refuses a date another statement of the account holds with 409, writing nothing", async () => {
      ownStatement({ date: "2026-11-30", balance: "10" });
      routes.push(["SELECT 1 FROM account_statements", () => [{ "?": 1 }]]);

      await expect(
        service.update(userId, statementId, { statementDate: "2026-10-31" }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(writes()).toEqual([]);
      const check = query.mock.calls.find((c) =>
        String(c[0]).includes("SELECT 1 FROM account_statements"),
      )!;
      expect(check[1]).toEqual([accountId, "2026-10-31", statementId]);
    });

    it("locks the account before the statement", async () => {
      ownStatement({ date: "2026-11-30", balance: "10" });
      routes.push(["LAG(", () => [listRow()]]);

      await service.update(userId, statementId, { statementBalance: 20 });

      expect(lockAccountRowKeyShare).not.toHaveBeenCalled();
      expect(
        (lockAccountRow as jest.Mock).mock.invocationCallOrder[0],
      ).toBeLessThan(
        (lockAccountStatementRow as jest.Mock).mock.invocationCallOrder[0],
      );
    });

    it("moves the date and writes the balance as given", async () => {
      ownStatement({ date: "2026-11-30", balance: "10.00000000" });
      routes.push(["LAG(", () => [listRow()]]);

      await service.update(userId, statementId, {
        statementDate: "2026-12-01",
        statementBalance: 12.3457,
      });

      const update = query.mock.calls.find((c) =>
        String(c[0]).includes("UPDATE account_statements"),
      )!;
      expect(update[1]).toEqual([statementId, "2026-12-01", 12.3457]);
    });

    it("refuses a balance with more places than the account currency, writing nothing", async () => {
      ownStatement({ date: "2026-11-30", balance: "10" });

      await expect(
        service.update(userId, statementId, {
          statementDate: "2026-12-01",
          statementBalance: 12.345678,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(writes()).toEqual([]);
    });

    it("clears the balance with null and keeps the date", async () => {
      ownStatement({ date: "2026-11-30", balance: "10" });
      routes.push(["LAG(", () => [listRow()]]);

      await service.update(userId, statementId, { statementBalance: null });

      const update = query.mock.calls.find((c) =>
        String(c[0]).includes("UPDATE account_statements"),
      )!;
      expect(update[1]).toEqual([statementId, null, null]);
    });

    it("writes nothing when no value differs (same date, same balance)", async () => {
      ownStatement({ date: "2026-11-30", balance: "10.12340000" });
      routes.push(["LAG(", () => [listRow()]]);

      await service.update(userId, statementId, {
        statementDate: "2026-11-30",
        statementBalance: 10.1234,
      });

      expect(writes()).toEqual([]);
      expect(sqls().some((s) => s.includes("SELECT 1 FROM"))).toBe(false);
    });

    it("answers 404 for a foreign statement and writes nothing", async () => {
      await expect(
        service.update(userId, statementId, { statementBalance: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(lockAccountRow).not.toHaveBeenCalled();
      expect(writes()).toEqual([]);
    });

    it("answers 404 when the account lock finds the account gone", async () => {
      routes.push([
        "SELECT account_id FROM account_statements",
        () => [{ account_id: accountId }],
      ]);

      await expect(
        service.update(userId, statementId, { statementBalance: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(lockAccountStatementRow).not.toHaveBeenCalled();
      expect(writes()).toEqual([]);
    });

    it("answers 404 when the statement is gone under the lock", async () => {
      ownStatement({ date: "2026-11-30", balance: null });
      (lockAccountStatementRow as jest.Mock).mockResolvedValue(null);

      await expect(
        service.update(userId, statementId, { statementBalance: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(writes()).toEqual([]);
    });
  });

  describe("remove", () => {
    it("deletes the statement under both locks, owner-scoped", async () => {
      ownStatement({ date: "2026-11-30", balance: null });

      await service.remove(userId, statementId);

      const del = query.mock.calls.find((c) =>
        String(c[0]).includes("DELETE FROM account_statements"),
      )!;
      expect(del[1]).toEqual([statementId, userId]);
      expect(lockAccountStatementRow).toHaveBeenCalledWith(
        expect.anything(),
        statementId,
        userId,
      );
    });

    it("answers 404 for a foreign statement and deletes nothing", async () => {
      await expect(service.remove(userId, statementId)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(writes()).toEqual([]);
    });
  });
});
