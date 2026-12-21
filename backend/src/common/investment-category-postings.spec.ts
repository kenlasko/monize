import { InvestmentAction } from "../securities/entities/investment-transaction.entity";
import {
  BASIS_CHARGE_ACTIONS,
  investmentCategoryPostingsSql,
} from "./investment-category-postings";

// The SQL runs against PostgreSQL in
// test/integration/investment-category-postings.integration.spec.ts; this
// holds the parts of its text a refactor could quietly drop.
describe("investmentCategoryPostingsSql", () => {
  const sql = investmentCategoryPostingsSql().replace(/\s+/g, " ");

  it("is one derived table of two branches, with no bound parameter", () => {
    expect(sql.startsWith("( SELECT")).toBe(true);
    expect(sql.trim().endsWith(")")).toBe(true);
    expect(sql.match(/UNION ALL/g)).toHaveLength(1);
    expect(sql).not.toMatch(/\$\d/);
  });

  it("posts nothing for a VOID row or an uncategorized line or distribution", () => {
    expect(sql.match(/it\.status != 'VOID'/g)).toHaveLength(2);
    expect(sql).toContain("icp_line.category_id IS NOT NULL");
    expect(sql).toContain("it.income_category_id IS NOT NULL");
    // A reinvest with neither a total nor a price records no income.
    expect(sql).toContain("icp_gross.gross IS NOT NULL");
  });

  it("signs a charge as money out and a gross as money in", () => {
    expect(sql).toContain("-icp_line.amount");
    expect(sql).toContain("it.total_amount + COALESCE(it.commission, 0)");
  });

  it("converts at the row's own rate, and leaves a row with no positive rate in the security's currency", () => {
    expect(sql).toContain("AND it.exchange_rate > 0)");
    expect(sql).toContain("* it.exchange_rate, ");
    // A row with no positive rate posts in the security's currency, never NULL.
    expect(sql).not.toMatch(/THEN NULL/);
  });

  it("names every column a consumer reads", () => {
    for (const column of [
      "investment_transaction_id",
      "charge_id",
      "category_id",
      "amount",
      "basis_charge",
      "posting_kind",
      "memo",
      "account_id",
      "currency_code",
      "original_currency_code",
      "exchange_rate",
      "action",
    ]) {
      expect(sql).toContain(`AS ${column}`);
    }
  });
});

describe("BASIS_CHARGE_ACTIONS", () => {
  it("is every action whose base puts a charge inside a basis or a gain (spec 10)", () => {
    expect([...BASIS_CHARGE_ACTIONS].sort()).toEqual(
      [
        InvestmentAction.BUY,
        InvestmentAction.SELL,
        InvestmentAction.REDEEM,
        InvestmentAction.REINVEST,
        InvestmentAction.REINVEST_INTEREST,
        InvestmentAction.REINVEST_CAPITAL_GAIN_SHORT,
        InvestmentAction.REINVEST_CAPITAL_GAIN_LONG,
        InvestmentAction.REINVEST_CAPITAL_GAIN_MEDIUM,
        InvestmentAction.RETURN_OF_CAPITAL,
        InvestmentAction.SHORT_SELL,
        InvestmentAction.BUY_TO_COVER,
        InvestmentAction.BUY_TO_OPEN,
        InvestmentAction.SELL_TO_CLOSE,
        InvestmentAction.SELL_TO_OPEN,
        InvestmentAction.BUY_TO_CLOSE,
      ].sort(),
    );
  });
});
