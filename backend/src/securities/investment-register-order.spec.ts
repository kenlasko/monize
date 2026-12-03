import { BadRequestException } from "@nestjs/common";
import {
  applyInvestmentRegisterOrder,
  DEFAULT_INVESTMENT_TRANSACTION_SORT,
  INVESTMENT_TRANSACTION_SORT_FIELDS,
  investmentRegisterPrimaryOrder,
  parseInvestmentTransactionSort,
} from "./investment-register-order";

function recordingBuilder() {
  const calls: unknown[][] = [];
  const builder = {
    orderBy: (...args: unknown[]) => {
      calls.push(["orderBy", ...args]);
      return builder;
    },
    addOrderBy: (...args: unknown[]) => {
      calls.push(["addOrderBy", ...args]);
      return builder;
    },
  };
  return { builder, calls };
}

describe("investment register order", () => {
  it("keeps the newest-first register a caller that sends no sort always had", () => {
    const { builder, calls } = recordingBuilder();
    applyInvestmentRegisterOrder(builder as never);
    expect(calls).toEqual([
      ["orderBy", "it.transactionDate", "DESC", undefined],
      ["addOrderBy", "it.createdAt", "DESC"],
      ["addOrderBy", "it.id", "DESC"],
    ]);
  });

  it("reads one column's rows chronologically, then breaks a tie on a unique key", () => {
    const { builder, calls } = recordingBuilder();
    applyInvestmentRegisterOrder(builder as never, {
      field: "symbol",
      direction: "ASC",
    });
    expect(calls).toEqual([
      ["orderBy", "security.symbol", "ASC", "NULLS LAST"],
      ["addOrderBy", "it.transactionDate", "ASC"],
      ["addOrderBy", "it.createdAt", "ASC"],
      ["addOrderBy", "it.id", "ASC"],
    ]);
  });

  it("orders every field by a plain alias.property TypeORM can page", () => {
    for (const field of INVESTMENT_TRANSACTION_SORT_FIELDS) {
      expect(investmentRegisterPrimaryOrder(field).expression).toMatch(
        /^[a-z]+\.[A-Za-z]+$/,
      );
    }
  });

  it("sinks the blanks of a nullable column in both directions", () => {
    expect(investmentRegisterPrimaryOrder("shares").nulls).toBe("NULLS LAST");
    expect(investmentRegisterPrimaryOrder("price").nulls).toBe("NULLS LAST");
    expect(investmentRegisterPrimaryOrder("symbol").nulls).toBe("NULLS LAST");
    expect(investmentRegisterPrimaryOrder("date").nulls).toBeUndefined();
  });

  describe("parseInvestmentTransactionSort", () => {
    it("defaults an absent sort to the date, newest first", () => {
      expect(parseInvestmentTransactionSort(undefined, undefined)).toEqual(
        DEFAULT_INVESTMENT_TRANSACTION_SORT,
      );
      expect(parseInvestmentTransactionSort("", "")).toEqual(
        DEFAULT_INVESTMENT_TRANSACTION_SORT,
      );
    });

    it("accepts every field in either direction, case-insensitively", () => {
      for (const field of INVESTMENT_TRANSACTION_SORT_FIELDS) {
        expect(
          parseInvestmentTransactionSort(field.toUpperCase(), "Asc"),
        ).toEqual({ field, direction: "ASC" });
      }
      expect(parseInvestmentTransactionSort("total", "desc")).toEqual({
        field: "total",
        direction: "DESC",
      });
    });

    it.each([
      ["a column the register does not draw", "payee", "asc"],
      ["a direction that is neither", "date", "up"],
      ["a repeated key", ["date", "total"], "asc"],
    ])("refuses %s", (_label, sortBy, direction) => {
      expect(() => parseInvestmentTransactionSort(sortBy, direction)).toThrow(
        BadRequestException,
      );
    });
  });
});
