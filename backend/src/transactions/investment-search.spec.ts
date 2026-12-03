import {
  INVESTMENT_SEARCH_ENUM_VALUES,
  parseInvestmentSearch,
  parseTransactionSearch,
  SearchTerm,
} from "./transaction-search-query.util";
import { buildInvestmentSearchWhere } from "./transaction-search.util";

/**
 * The investment register's search (`docs/specs/advanced-search.md` section
 * 15): the Transactions grammar over a trade's own fields.
 */

const EN = { numberFormat: "en-US", dateFormat: "YYYY-MM-DD" };
const DE = { numberFormat: "de-DE", dateFormat: "DD.MM.YYYY" };

type Shape = Pick<SearchTerm, "field" | "op" | "value" | "negated"> &
  Partial<Pick<SearchTerm, "valueTo" | "ignored">>;

function shapes(input: string, formats = EN): Shape[] {
  return parseInvestmentSearch(input, formats).terms.map((term) => {
    const shape: Shape = {
      field: term.field,
      op: term.op,
      value: term.value,
      negated: term.negated,
    };
    if (term.valueTo !== undefined) shape.valueTo = term.valueTo;
    if (term.ignored !== undefined) shape.ignored = term.ignored;
    return shape;
  });
}

function where(input: string, formats = EN) {
  return buildInvestmentSearchWhere(
    parseInvestmentSearch(input, formats).terms,
    {
      investment: "it",
      paramPrefix: "itSearch",
    },
  );
}

describe("parseInvestmentSearch", () => {
  it("reads the investment fields and their aliases, case-insensitively", () => {
    expect(
      shapes("symbol:aapl Security:=VFV action:buy memo:x desc:y account:rrsp"),
    ).toEqual([
      { field: "symbol", op: "contains", value: "aapl", negated: false },
      { field: "symbol", op: "exact", value: "VFV", negated: false },
      { field: "action", op: "contains", value: "buy", negated: false },
      { field: "memo", op: "contains", value: "x", negated: false },
      { field: "memo", op: "contains", value: "y", negated: false },
      { field: "account", op: "contains", value: "rrsp", negated: false },
    ]);
  });

  it("reads quantity, price and amount as numbers with comparators and ranges", () => {
    expect(shapes("qty:>=100 shares:5 price:10..20 amount:<1,000.50")).toEqual([
      { field: "quantity", op: "gte", value: "100", negated: false },
      { field: "quantity", op: "eq", value: "5", negated: false },
      {
        field: "price",
        op: "between",
        value: "10",
        valueTo: "20",
        negated: false,
      },
      { field: "amount", op: "lt", value: "1000.5", negated: false },
    ]);
  });

  it("reads numbers in the user's own format", () => {
    expect(shapes("price:12,5", DE)).toEqual([
      { field: "price", op: "eq", value: "12.5", negated: false },
    ]);
  });

  it("reads dates as on the Transactions register", () => {
    expect(shapes("date:2026-03")).toEqual([
      {
        field: "date",
        op: "between",
        value: "2026-03-01",
        valueTo: "2026-03-31",
        negated: false,
      },
    ]);
  });

  it("accepts its own has: values and the transaction statuses", () => {
    expect(
      shapes("has:fees -has:Taxes has:charges has:memo status:void"),
    ).toEqual([
      { field: "has", op: "eq", value: "fees", negated: false },
      { field: "has", op: "eq", value: "taxes", negated: true },
      { field: "has", op: "eq", value: "charges", negated: false },
      { field: "has", op: "eq", value: "memo", negated: false },
      { field: "status", op: "eq", value: "void", negated: false },
    ]);
    expect(INVESTMENT_SEARCH_ENUM_VALUES.has).toEqual([
      "fees",
      "taxes",
      "charges",
      "memo",
    ]);
  });

  it("marks a has: value of the Transactions register malformed", () => {
    expect(shapes("has:attachment")).toEqual([
      {
        field: "any",
        op: "contains",
        value: "has:attachment",
        negated: false,
        ignored: "malformed",
      },
    ]);
  });

  it("reads a Transactions-only field name as plain text", () => {
    // `payee:` is no field here, so the term is the word it is.
    expect(shapes("payee:costco is:split")).toEqual([
      { field: "any", op: "contains", value: "payee:costco", negated: false },
      { field: "any", op: "contains", value: "is:split", negated: false },
    ]);
  });

  it("has no reference, so #10 is flagged rather than read as one", () => {
    expect(shapes("#10")).toEqual([
      {
        field: "any",
        op: "contains",
        value: "#10",
        negated: false,
        ignored: "malformed",
      },
    ]);
  });

  it("leaves the Transactions vocabulary unchanged", () => {
    // The investment fields are not fields there.
    expect(
      parseTransactionSearch("symbol:aapl has:fees", EN).terms.map((t) => [
        t.field,
        t.ignored,
      ]),
    ).toEqual([
      ["any", undefined],
      ["any", "malformed"],
    ]);
    expect(parseTransactionSearch("#10", EN).terms[0].field).toBe("ref");
  });
});

describe("buildInvestmentSearchWhere", () => {
  it("returns null for a blank search and for only empty terms", () => {
    expect(
      buildInvestmentSearchWhere([], { investment: "it", paramPrefix: "p" }),
    ).toBeNull();
    expect(where("symbol:")).toBeNull();
  });

  it("reads a bare word across symbol, name, action and memo, never the account", () => {
    const clause = where("apple");
    expect(clause?.sql).toContain("it.description ILIKE :itSearch0");
    // The action is a PostgreSQL enum: it is read as text, never bare.
    expect(clause?.sql).toContain("it.action::text ILIKE :itSearch0");
    expect(clause?.sql).toContain(
      "replace(it.action::text, '_', ' ') ILIKE :itSearch0",
    );
    expect(clause?.sql).not.toMatch(/it\.action ILIKE/);
    expect(clause?.sql).toContain("search_s.symbol ILIKE :itSearch0");
    expect(clause?.sql).toContain("search_s.name ILIKE :itSearch0");
    expect(clause?.sql).not.toContain("accounts");
    expect(clause?.params).toEqual({ itSearch0: "%apple%" });
  });

  it("matches a bare number against the total, quantity and price", () => {
    const clause = where("100");
    expect(clause?.sql).toContain(
      "ABS(it.total_amount) = CAST(:itSearch1 AS numeric)",
    );
    expect(clause?.sql).toContain(
      "ABS(it.quantity) = CAST(:itSearch1 AS numeric)",
    );
    expect(clause?.sql).toContain("it.price = CAST(:itSearch1 AS numeric)");
    expect(clause?.params.itSearch1).toBe(100);
  });

  it("matches a bare date against the trade date", () => {
    const clause = where("2026-03-05");
    expect(clause?.sql).toContain(
      "it.transaction_date = CAST(:itSearch1 AS date)",
    );
    expect(clause?.params.itSearch1).toBe("2026-03-05");
  });

  it("escapes LIKE metacharacters once", () => {
    expect(where("memo:50%_off")?.params).toEqual({
      itSearch0: "%50\\%\\_off%",
    });
  });

  it("matches symbol: against the security's symbol or name", () => {
    const clause = where("symbol:=vfv");
    expect(clause?.sql).toContain(
      "EXISTS (SELECT 1 FROM securities search_s WHERE search_s.id = it.security_id AND (btrim(search_s.symbol) ILIKE :itSearch0 OR btrim(search_s.name) ILIKE :itSearch0))",
    );
    expect(clause?.params).toEqual({ itSearch0: "vfv" });
  });

  it("matches action:, memo: and account: on their own columns", () => {
    const clause = where("action:reinvest* memo:x account:tfsa");
    expect(clause?.sql).toContain("it.action::text ILIKE :itSearch0");
    expect(clause?.params.itSearch0).toBe("reinvest%");
    expect(clause?.sql).toContain("it.description ILIKE :itSearch1");
    expect(clause?.sql).toContain(
      "search_a.id = it.account_id AND search_a.name ILIKE :itSearch2",
    );
  });

  it("casts the enum action column before btrim on an exact action: term", () => {
    const sql = where("action:=buy")?.sql ?? "";
    expect(sql).toContain("btrim(it.action::text) ILIKE :itSearch0");
    expect(sql).toContain(
      "btrim(replace(it.action::text, '_', ' ')) ILIKE :itSearch0",
    );
    expect(sql).not.toMatch(/btrim\(it\.action\)/);
  });

  it("finds rows with fees, taxes or either through a non-zero charge line", () => {
    const fees = where("has:fees")?.sql ?? "";
    expect(fees).toContain("FROM investment_transaction_charges search_ch");
    expect(fees).toContain("search_ch.investment_transaction_id = it.id");
    expect(fees).toContain("search_ch.kind IN ('FEE')");
    expect(fees).toContain("search_ch.amount > 0");
    expect(where("has:taxes")?.sql).toContain("search_ch.kind IN ('TAX')");
    expect(where("has:charges")?.sql).toContain(
      "search_ch.kind IN ('FEE', 'TAX')",
    );
    expect(where("has:memo")?.sql).toContain(
      "NULLIF(btrim(it.description), '') IS NOT NULL",
    );
  });

  it("maps status: to the shared status enum", () => {
    const clause = where("status:reconciled");
    expect(clause?.sql).toContain("it.status = :itSearch0");
    expect(clause?.params).toEqual({ itSearch0: "RECONCILED" });
  });

  it("compares quantity, price and amount as magnitudes or values", () => {
    const clause = where("qty:>10 price:1..2 amount:<=500 date:>2026-01-31");
    expect(clause?.sql).toContain(
      "ABS(it.quantity) > CAST(:itSearch0 AS numeric)",
    );
    expect(clause?.sql).toContain(
      "it.price BETWEEN CAST(:itSearch1 AS numeric) AND CAST(:itSearch2 AS numeric)",
    );
    expect(clause?.sql).toContain(
      "ABS(it.total_amount) <= CAST(:itSearch3 AS numeric)",
    );
    expect(clause?.sql).toContain(
      "it.transaction_date > CAST(:itSearch4 AS date)",
    );
    expect(clause?.params).toEqual({
      itSearch0: 10,
      itSearch1: 1,
      itSearch2: 2,
      itSearch3: 500,
      itSearch4: "2026-01-31",
    });
  });

  it("negates outside the COALESCE so a row with no security keeps its place", () => {
    const clause = where("-symbol:aapl");
    expect(clause?.sql).toMatch(/^\(NOT COALESCE\(EXISTS/);
  });

  it("ANDs one condition per term", () => {
    const clause = where("has:fees symbol:aapl");
    expect(clause?.sql.split(" AND COALESCE(")).toHaveLength(2);
  });
});
