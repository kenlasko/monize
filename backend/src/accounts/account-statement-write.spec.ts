import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { lockAccountRow, lockAccountRowKeyShare } from "../common/db/locks";
import { Currency } from "../currencies/entities/currency.entity";
import { currencyPlacesRepoMock } from "../test-helpers/currency-places-testing";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import {
  lockStatementAccount,
  assertStatementBalancePrecision,
  StatementAccount,
  upsertAccountStatement,
} from "./account-statement-write";

jest.mock("../common/db/locks", () =>
  jest.requireActual("../test-helpers/locks-testing").locksMockModule(),
);

const userId = "user-1";
// USD has no row in the currency mock, so its places read as the column
// default (null): fiat, four money places.
const fiat: StatementAccount = {
  id: "acc-1",
  currencyCode: "USD",
  precision: { code: "USD", decimalPlaces: null },
};
const coin: StatementAccount = {
  id: "acc-2",
  currencyCode: "BTC",
  precision: { code: "BTC", decimalPlaces: 8 },
};

describe("account-statement-write", () => {
  let manager: Record<string, jest.Mock>;
  let currencies: ReturnType<typeof currencyPlacesRepoMock>;

  beforeEach(() => {
    currencies = currencyPlacesRepoMock({ BTC: 8 });
    manager = createScopedDbMocks([[Currency, currencies]]).manager;
    (lockAccountRow as jest.Mock).mockReset().mockResolvedValue(null);
    (lockAccountRowKeyShare as jest.Mock).mockReset().mockResolvedValue(null);
  });

  const m = () => manager as unknown as EntityManager;

  describe("lockStatementAccount", () => {
    it("is null for a missing or foreign account and reads nothing further", async () => {
      expect(
        await lockStatementAccount(m(), "acc-1", userId, "update"),
      ).toBeNull();
      expect(lockAccountRow).toHaveBeenCalledWith(m(), "acc-1", userId);
      expect(lockAccountRowKeyShare).not.toHaveBeenCalled();
      expect(manager.query).not.toHaveBeenCalled();
      expect(currencies.query).not.toHaveBeenCalled();
    });

    it("locks the account first, then reads its currency's places FOR KEY SHARE", async () => {
      (lockAccountRow as jest.Mock).mockResolvedValue({ id: "acc-2" });
      manager.query.mockResolvedValue([{ currency_code: "BTC" }]);

      const account = await lockStatementAccount(
        m(),
        "acc-2",
        userId,
        "update",
      );

      expect(account).toEqual(coin);
      expect(
        (lockAccountRow as jest.Mock).mock.invocationCallOrder[0],
      ).toBeLessThan(manager.query.mock.invocationCallOrder[0]);
      expect(manager.query.mock.calls[0][1]).toEqual(["acc-2", userId]);
      expect(currencies.query.mock.calls[0][0]).toContain("FOR KEY SHARE");
    });

    it("locks FOR KEY SHARE in keyShare mode, never FOR UPDATE", async () => {
      (lockAccountRowKeyShare as jest.Mock).mockResolvedValue({ id: "acc-1" });
      manager.query.mockResolvedValue([{ currency_code: "USD" }]);

      expect(
        await lockStatementAccount(m(), "acc-1", userId, "keyShare"),
      ).toEqual(fiat);
      expect(lockAccountRowKeyShare).toHaveBeenCalledWith(m(), "acc-1", userId);
      expect(lockAccountRow).not.toHaveBeenCalled();
    });

    it("is null in keyShare mode for a missing or foreign account", async () => {
      expect(
        await lockStatementAccount(m(), "acc-1", userId, "keyShare"),
      ).toBeNull();
      expect(manager.query).not.toHaveBeenCalled();
    });

    it("reads a fiat currency at four money places", async () => {
      (lockAccountRow as jest.Mock).mockResolvedValue({ id: "acc-1" });
      manager.query.mockResolvedValue([{ currency_code: "USD" }]);

      expect(
        await lockStatementAccount(m(), "acc-1", userId, "update"),
      ).toEqual(fiat);
    });
  });

  describe("assertStatementBalancePrecision", () => {
    it("accepts a balance at the account currency's money places", () => {
      expect(() =>
        assertStatementBalancePrecision(-1234.5678, fiat),
      ).not.toThrow();
      expect(() =>
        assertStatementBalancePrecision(0.12345678, coin),
      ).not.toThrow();
    });

    it("refuses one place more, never rounding it (INV-MONEY-001)", () => {
      expect(() => assertStatementBalancePrecision(-1234.56789, fiat)).toThrow(
        BadRequestException,
      );
      expect(() => assertStatementBalancePrecision(0.123456789, coin)).toThrow(
        BadRequestException,
      );
    });

    it("has nothing to refuse without a balance", () => {
      expect(() =>
        assertStatementBalancePrecision(undefined, fiat),
      ).not.toThrow();
      expect(() => assertStatementBalancePrecision(null, fiat)).not.toThrow();
    });
  });

  describe("upsertAccountStatement", () => {
    it("inserts on the unique index's conflict target, writing the balance as given", async () => {
      manager.query.mockResolvedValueOnce([{ id: "st-1", created: true }]);

      const result = await upsertAccountStatement(
        m(),
        userId,
        fiat,
        "2026-11-30",
        100.1234,
      );

      expect(result).toEqual({ id: "st-1", created: true });
      const [sql, params] = manager.query.mock.calls[0];
      expect(sql).toContain("ON CONFLICT (account_id, statement_date)");
      expect(sql).toContain(
        "COALESCE(EXCLUDED.statement_balance,\n                                         account_statements.statement_balance)",
      );
      expect(sql).toContain("IS DISTINCT FROM");
      expect(params).toEqual([userId, "acc-1", "2026-11-30", 100.1234]);
      expect(manager.query).toHaveBeenCalledTimes(1);
    });

    it("refuses a balance with more places than the currency, writing nothing", async () => {
      await expect(
        upsertAccountStatement(m(), userId, fiat, "2026-11-30", 100.12345),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(manager.query).not.toHaveBeenCalled();
    });

    it("passes null for an omitted balance, so the stored one is kept", async () => {
      manager.query.mockResolvedValueOnce([{ id: "st-1", created: false }]);

      const result = await upsertAccountStatement(
        m(),
        userId,
        fiat,
        "2026-11-30",
      );

      expect(result).toEqual({ id: "st-1", created: false });
      expect(manager.query.mock.calls[0][1][3]).toBeNull();
    });

    it("reads the existing row back when the unchanged repeat updated nothing", async () => {
      manager.query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: "st-9" }]);

      const result = await upsertAccountStatement(
        m(),
        userId,
        fiat,
        "2026-11-30",
        50,
      );

      expect(result).toEqual({ id: "st-9", created: false });
      expect(manager.query.mock.calls[1][1]).toEqual(["acc-1", "2026-11-30"]);
    });
  });
});
