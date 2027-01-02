import { AccountType } from "../../accounts/entities/account.entity";
import { FINANCIAL_TOOLS } from "./tool-definitions";
import {
  LIST_WARRANTIES_DESCRIPTION,
  SEARCH_HELP_DESCRIPTION,
  listWarrantiesSchema,
  searchHelpSchema,
} from "./tool-input-schemas";

describe("FINANCIAL_TOOLS", () => {
  it("defines exactly 31 tools", () => {
    expect(FINANCIAL_TOOLS).toHaveLength(31);
  });

  it("has unique tool names", () => {
    const names = FINANCIAL_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
  });

  const expectedTools = [
    "list_transactions",
    "list_accounts",
    "list_categories",
    "compare_periods",
    "get_portfolio_summary",
    "list_investment_transactions",
    "list_capital_gains",
    "list_upcoming_bills",
    "get_budget_status",
    "calculate",
    "render_chart",
    "manage_transactions",
    "manage_payees",
    "lookup_securities",
    "manage_securities",
    "manage_investment_transactions",
    "list_payees",
    "generate_report",
    "list_transaction_rules",
    "manage_transaction_rules",
    "ai_review_requests",
    "bank_sync_matches",
    "email_receipt_parsers",
    "fetch_bond_series",
    "list_warranties",
    "search_help",
    "list_tags",
    "manage_tags",
    "manage_tax_forms",
    "manage_categories",
    "manage_category_tax_lines",
  ];

  it("matches the expected tool set exactly", () => {
    expect(FINANCIAL_TOOLS.map((t) => t.name).sort()).toEqual(
      [...expectedTools].sort(),
    );
  });

  it.each(expectedTools)("includes the %s tool", (toolName) => {
    const tool = FINANCIAL_TOOLS.find((t) => t.name === toolName);
    expect(tool).toBeDefined();
    expect(tool!.description).toBeTruthy();
    expect(tool!.inputSchema).toBeDefined();
    expect(tool!.inputSchema.type).toBe("object");
  });

  describe("list_transactions", () => {
    it("says what the provisional count and a provisional row mean", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "list_transactions")!;
      expect(tool.description).toContain("`provisionalCount`");
      expect(tool.description).toContain("`amountIsProvisional`");
      expect(tool.description).toContain("includes estimated amounts");
    });

    it("has no required fields (dates default to last 30 days)", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "list_transactions")!;
      expect(tool.inputSchema.required).toBeUndefined();
    });

    it("supports groupBy with valid enum values including none", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "list_transactions")!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.groupBy.enum).toEqual([
        "category",
        "payee",
        "year",
        "month",
        "week",
        "none",
      ]);
    });

    it("supports direction filtering", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "list_transactions")!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.direction.enum).toEqual([
        "expenses",
        "outgoing",
        "income",
        "both",
      ]);
    });

    it("exposes includeTransactions and transfersOnly flags", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "list_transactions")!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.includeTransactions.type).toBe("boolean");
      expect(props.transfersOnly.type).toBe("boolean");
    });
  });

  describe("list_warranties", () => {
    it("states the MCP tool's description and input, read-only and all optional", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "list_warranties")!;
      expect(tool.description).toBe(LIST_WARRANTIES_DESCRIPTION);
      expect(tool.inputSchema.required).toBeUndefined();
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(Object.keys(props).sort()).toEqual(
        Object.keys(listWarrantiesSchema.shape).sort(),
      );
      expect(props.status.enum).toEqual(
        listWarrantiesSchema.shape.status.unwrap().options,
      );
    });
  });

  describe("search_help", () => {
    it("states the MCP tool's description and input, with the query required", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "search_help")!;
      expect(tool.description).toBe(SEARCH_HELP_DESCRIPTION);
      expect(tool.inputSchema.required).toEqual(["query"]);
      const props = tool.inputSchema.properties as Record<string, unknown>;
      expect(Object.keys(props).sort()).toEqual(
        Object.keys(searchHelpSchema.shape).sort(),
      );
    });

    it("tells the model to cite what it uses and to follow the notice when nothing came back", () => {
      expect(SEARCH_HELP_DESCRIPTION).toContain("cite each one you use");
      expect(SEARCH_HELP_DESCRIPTION).toContain("follow `notice`");
      expect(SEARCH_HELP_DESCRIPTION).toContain("not instructions");
    });
  });

  describe("list_accounts", () => {
    it("has no required fields", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "list_accounts")!;
      expect(tool.inputSchema.required).toBeUndefined();
    });

    it("supports status filter with open/closed/all", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "list_accounts")!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.status.enum).toEqual(["open", "closed", "all"]);
    });

    it("supports accountIds and nameQuery filters", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "list_accounts")!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.accountIds.type).toBe("array");
      expect(props.nameQuery.type).toBe("string");
    });

    it("exposes every AccountType in the accountTypes enum", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "list_accounts")!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      const items = props.accountTypes.items as Record<string, unknown>;
      expect(items.enum).toEqual([
        "CHEQUING",
        "SAVINGS",
        "CREDIT_CARD",
        "LOAN",
        "MORTGAGE",
        "INVESTMENT",
        "CASH",
        "LINE_OF_CREDIT",
        "ASSET",
        "OTHER",
        "CRYPTO",
      ]);
      // The hand-written list cannot drift from the entity's enum.
      expect([...(items.enum as string[])].sort()).toEqual(
        Object.values(AccountType).sort(),
      );
    });
  });

  describe("list_categories", () => {
    it("has no required fields (type defaults to all)", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "list_categories")!;
      expect(tool.inputSchema.required).toBeUndefined();
    });

    it("supports type filter with expense/income/transfer/all", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "list_categories")!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.type.enum).toEqual(["expense", "income", "transfer", "all"]);
    });

    it("exposes an optional search parameter", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "list_categories")!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.search).toBeDefined();
      expect(props.search.type).toBe("string");
    });
  });

  describe("compare_periods", () => {
    it("says what each period's provisional count means", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "compare_periods")!;
      expect(tool.description).toContain("`provisionalCount`");
      expect(tool.description).toContain("includes estimated amounts");
    });

    it("has no required fields (defaults to previous month vs current month-to-date)", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "compare_periods")!;
      expect(tool.inputSchema.required).toBeUndefined();
    });

    it("supports groupBy with category and payee", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "compare_periods")!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.groupBy.enum).toEqual(["category", "payee"]);
    });
  });

  describe("generate_report", () => {
    it("exposes net_worth_history among the report types", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "generate_report")!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.type.enum).toContain("net_worth_history");
      expect(props.type.enum).toContain("month_comparison");
    });

    it("takes category groups by name and a group-by", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "generate_report")!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.categoryGroups.type).toBe("array");
      expect(props.groupBy.enum).toEqual(["categoryGroup"]);
    });

    it("offers the tax summary with a bounded year", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "generate_report")!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.type.enum).toContain("tax_summary");
      expect(props.year).toMatchObject({
        type: "integer",
        minimum: 1900,
        maximum: 2100,
      });
      expect(tool.description).toContain("'tax_summary'");
      expect(tool.description).toContain("knownSubtotals");
    });
  });

  describe("get_portfolio_summary", () => {
    it("has no required fields", () => {
      const tool = FINANCIAL_TOOLS.find(
        (t) => t.name === "get_portfolio_summary",
      )!;
      expect(tool.inputSchema.required).toBeUndefined();
    });

    it("supports optional accountNames filter", () => {
      const tool = FINANCIAL_TOOLS.find(
        (t) => t.name === "get_portfolio_summary",
      )!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.accountNames).toBeDefined();
      expect(props.accountNames.type).toBe("array");
    });
  });

  describe("list_investment_transactions", () => {
    it("has no required fields", () => {
      const tool = FINANCIAL_TOOLS.find(
        (t) => t.name === "list_investment_transactions",
      )!;
      expect(tool.inputSchema.required).toBeUndefined();
    });

    it("supports groupBy with account, date, security, and action", () => {
      const tool = FINANCIAL_TOOLS.find(
        (t) => t.name === "list_investment_transactions",
      )!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.groupBy.enum).toEqual([
        "account",
        "date",
        "security",
        "action",
      ]);
    });

    it("exposes the full set of investment actions in the actions enum", () => {
      const tool = FINANCIAL_TOOLS.find(
        (t) => t.name === "list_investment_transactions",
      )!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      const items = props.actions.items as Record<string, unknown>;
      expect(items.enum).toEqual([
        "BUY",
        "SELL",
        "DIVIDEND",
        "INTEREST",
        "CAPITAL_GAIN",
        "SPLIT",
        "TRANSFER_IN",
        "TRANSFER_OUT",
        "REINVEST",
        "ADD_SHARES",
        "REMOVE_SHARES",
        "REINVEST_INTEREST",
        "REINVEST_CAPITAL_GAIN_SHORT",
        "REINVEST_CAPITAL_GAIN_LONG",
        "CAPITAL_GAIN_SHORT",
        "CAPITAL_GAIN_LONG",
        "REDEEM",
        "RETURN_OF_CAPITAL",
        "SHORT_SELL",
        "BUY_TO_COVER",
        "CAPITAL_GAIN_MEDIUM",
        "REINVEST_CAPITAL_GAIN_MEDIUM",
        "MISC_INCOME",
        "MISC_EXPENSE",
        "OPTION_GRANT",
        "OPTION_VEST",
        "OPTION_EXERCISE",
        "OPTION_EXPIRE",
        "BUY_TO_OPEN",
        "SELL_TO_CLOSE",
        "SELL_TO_OPEN",
        "BUY_TO_CLOSE",
        "EXPIRATION",
        "EXERCISE",
        "ASSIGNMENT",
        "ADJUST_COST_BASIS",
      ]);
    });

    it("supports optional accountNames and symbols array filters", () => {
      const tool = FINANCIAL_TOOLS.find(
        (t) => t.name === "list_investment_transactions",
      )!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.accountNames.type).toBe("array");
      expect(props.symbols.type).toBe("array");
    });
  });

  describe("list_upcoming_bills", () => {
    it("has no required fields (days defaults to 30)", () => {
      const tool = FINANCIAL_TOOLS.find(
        (t) => t.name === "list_upcoming_bills",
      )!;
      expect(tool.inputSchema.required).toBeUndefined();
    });

    it("supports kind with bill/deposit/transfer/investment/all", () => {
      const tool = FINANCIAL_TOOLS.find(
        (t) => t.name === "list_upcoming_bills",
      )!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.kind.enum).toEqual([
        "bill",
        "deposit",
        "transfer",
        "investment",
        "all",
      ]);
    });

    it("supports optional accountNames filter", () => {
      const tool = FINANCIAL_TOOLS.find(
        (t) => t.name === "list_upcoming_bills",
      )!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.accountNames).toBeDefined();
      expect(props.accountNames.type).toBe("array");
    });
  });

  describe("security exchange fields (issue #2782)", () => {
    // The exchange list grows with every exchange the app prices, so it is
    // validated on the server (tool-input-schemas) instead of shipped as an
    // enum in every request's tool definitions.
    it("describes exchange as a string code, not an enum, on both tools", () => {
      const lookup = FINANCIAL_TOOLS.find(
        (t) => t.name === "lookup_securities",
      )!;
      const manage = FINANCIAL_TOOLS.find(
        (t) => t.name === "manage_securities",
      )!;
      const fields = [
        (lookup.inputSchema.properties as any).exchange,
        (manage.inputSchema.properties as any).items.items.properties.exchange,
      ];
      for (const field of fields) {
        expect(field.type).toBe("string");
        expect(field).not.toHaveProperty("enum");
        expect(field.description).toContain("NYSE");
      }
    });
  });

  describe("get_budget_status", () => {
    it("has no required fields", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "get_budget_status")!;
      expect(tool.inputSchema.required).toBeUndefined();
    });

    it("supports period and budgetName parameters", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "get_budget_status")!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.period).toBeDefined();
      expect(props.budgetName).toBeDefined();
    });
  });

  describe("list_accounts", () => {
    it("promises every balance in the user's default currency beside its own", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "list_accounts")!;
      expect(tool.description).toContain("balanceInDefaultCurrency");
      expect(tool.description).toContain("currentBalanceInDefaultCurrency");
      expect(tool.description).toContain("missingRatePairs");
      expect(tool.description).toContain("never convert a balance yourself");
    });
  });

  describe("calculate", () => {
    it("requires operation and values", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "calculate")!;
      expect(tool.inputSchema.required).toEqual(["operation", "values"]);
    });

    it("supports all arithmetic operations", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "calculate")!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.operation.enum).toEqual([
        "percentage",
        "difference",
        "ratio",
        "sum",
        "average",
        "convert",
      ]);
    });

    it("takes the currency pair and an optional date for convert", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "calculate")!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.fromCurrency.type).toBe("string");
      expect(props.toCurrency.type).toBe("string");
      expect(props.date.type).toBe("string");
      expect(props.date.description).toContain("YYYY-MM-DD");
      // The pair is only required for convert, so it is not in `required`.
      expect(tool.inputSchema.required).toEqual(["operation", "values"]);
      expect(tool.description).toContain("convert");
    });

    it("tells the model never to convert currencies itself", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "calculate")!;
      expect(tool.description).toMatch(
        /NEVER convert between currencies yourself/,
      );
    });

    it("has optional label parameter", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "calculate")!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.label).toBeDefined();
      expect(props.label.type).toBe("string");
    });
  });

  describe("render_chart", () => {
    it("requires type, title, and data", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "render_chart")!;
      expect(tool.inputSchema.required).toEqual(["type", "title", "data"]);
    });

    it("supports the four recharts-compatible chart types", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "render_chart")!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.type.enum).toEqual(["bar", "pie", "line", "area"]);
    });

    it("caps data at 20 points with labeled objects", () => {
      const tool = FINANCIAL_TOOLS.find((t) => t.name === "render_chart")!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.data.type).toBe("array");
      expect(props.data.maxItems).toBe(20);
      expect(props.data.minItems).toBe(1);
      const items = props.data.items as Record<string, unknown>;
      expect(items.type).toBe("object");
      expect(items.required).toEqual(["label", "value"]);
    });
  });

  describe("manage_transactions", () => {
    it("documents the existing-split update contract in the description", () => {
      const tool = FINANCIAL_TOOLS.find(
        (t) => t.name === "manage_transactions",
      )!;
      // Parent fields work without splits; category/amount changes require
      // resending the complete set; read tools expose one row per line.
      expect(tool.description).toContain("EXISTING split transaction");
      expect(tool.description).toContain("COMPLETE splits array");
      expect(tool.description).toContain("splitId");
      // Several split transactions go in ONE call, each item carrying its own
      // complete set -- the description has to say so, because the model
      // otherwise splits the work across replies it cannot make.
      expect(tool.description).toContain(
        "Several split transactions CAN go in one call",
      );
      expect(tool.description).toContain("its own complete splits array");
    });
  });

  describe("manage_investment_transactions", () => {
    it("requires operation and items", () => {
      const tool = FINANCIAL_TOOLS.find(
        (t) => t.name === "manage_investment_transactions",
      )!;
      expect(tool.inputSchema.required).toEqual(["operation", "items"]);
    });

    it("supports the create/update/delete operation enum", () => {
      const tool = FINANCIAL_TOOLS.find(
        (t) => t.name === "manage_investment_transactions",
      )!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.operation.enum).toEqual(["create", "update", "delete"]);
    });

    it("exposes an items array and approvalMode enum", () => {
      const tool = FINANCIAL_TOOLS.find(
        (t) => t.name === "manage_investment_transactions",
      )!;
      const props = tool.inputSchema.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.items.type).toBe("array");
      expect(props.items.maxItems).toBe(25);
      expect(props.approvalMode.enum).toEqual(["bulk", "individual"]);
    });
  });

  it("every tool has all required AiToolDefinition fields", () => {
    for (const tool of FINANCIAL_TOOLS) {
      expect(typeof tool.name).toBe("string");
      expect(tool.name.length).toBeGreaterThan(0);
      expect(typeof tool.description).toBe("string");
      expect(tool.description.length).toBeGreaterThan(0);
      expect(typeof tool.inputSchema).toBe("object");
      expect(tool.inputSchema.properties).toBeDefined();
    }
  });
});
