import { BadRequestException } from "@nestjs/common";
import { McpServer } from "@modelcontextprotocol/server";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { McpInvestmentsTools } from "./investments.tool";
import { McpWriteLimiter } from "../mcp-write-limiter";
import { AuthAttemptCounterService } from "../../auth/auth-attempt-counter.service";
import { createAuthAttemptCounterMock } from "../../test-helpers/auth-attempt-counter-testing";
import { mcpTestCtx, McpTestContext } from "../testing/mcp-test-context";
import { AiActionBuilderService } from "../../ai/actions/ai-action-builder.service";
import type { AiActionSigningService } from "../../ai/actions/ai-action-signing.service";

describe("McpInvestmentsTools", () => {
  let tool: McpInvestmentsTools;
  let portfolioService: Record<string, jest.Mock>;
  let investmentTransactionsService: Record<string, jest.Mock>;
  let securitiesService: Record<string, jest.Mock>;
  let securityPrepService: Record<string, jest.Mock>;
  let accountsService: Record<string, jest.Mock>;
  let server: {
    registerTool: jest.Mock;
    server: { getClientCapabilities: jest.Mock };
  };
  let elicitInput: jest.Mock;
  let relayService: { emitPendingAction: jest.Mock };
  let actionBuilderRef: Record<string, jest.Mock>;
  let ctx: McpTestContext;
  const handlers: Record<string, (...args: any[]) => any> = {};
  const configs: Record<string, any> = {};

  beforeEach(() => {
    portfolioService = {
      getPortfolioSummary: jest.fn(),
      getLlmSummary: jest.fn(),
    };

    investmentTransactionsService = {
      getLlmInvestmentTransactions: jest.fn(),
      getLlmCapitalGains: jest.fn(),
      previewCreateInvestmentTransaction: jest.fn(),
      prepareUpdateInvestmentSingle: jest.fn(),
      previewDeleteInvestmentTransaction: jest.fn(),
      prepareCreateInvestmentSingle: jest.fn(),
      prepareCreateInvestmentBulk: jest.fn(),
      prepareUpdateInvestmentBulk: jest.fn(),
      prepareDeleteInvestmentBulk: jest.fn(),
      create: jest.fn(),
      createBulk: jest.fn(),
      update: jest.fn(),
      remove: jest.fn().mockResolvedValue(undefined),
    };

    // Default: not serving a relayed prompt, so the tool uses its normal
    // (direct MCP-client) confirmation path and the existing assertions hold.
    securitiesService = {
      previewCreateSecurity: jest.fn(),
      lookupSecuritiesForLlm: jest.fn(),
      listSecuritiesInAccount: jest.fn(),
      listSecuritiesForLlm: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      remove: jest.fn().mockResolvedValue(undefined),
    };

    securityPrepService = {
      prepareCreateSecuritySingle: jest.fn(),
      prepareUpdateSecuritySingle: jest.fn(),
      prepareDeleteSecuritySingle: jest.fn(),
      prepareCreateSecurities: jest.fn(),
      prepareUpdateSecurities: jest.fn(),
      prepareDeleteSecurities: jest.fn(),
    };

    accountsService = {
      resolveByName: jest.fn(),
      resolveBrokerageByNameOrId: jest.fn(),
      // Default: no name filter resolves to "all accounts"; tests that pass
      // accountNames override this with resolved ids or an error.
      resolveAccountFilter: jest
        .fn()
        .mockResolvedValue({ accountIds: undefined }),
    };

    relayService = { emitPendingAction: jest.fn().mockResolvedValue(false) };
    // The investment cards are the real builder's, so a commit reads the
    // descriptor it would sign; only the signature is stubbed.
    const realBuilder = new AiActionBuilderService({
      sign: () => "sig",
    } as unknown as AiActionSigningService);
    const actionBuilder = {
      buildCreateInvestmentTransaction: jest.fn(
        (
          ...args: Parameters<
            AiActionBuilderService["buildCreateInvestmentTransaction"]
          >
        ) => realBuilder.buildCreateInvestmentTransaction(...args),
      ),
      buildCreateInvestmentTransactions: jest.fn(
        (
          ...args: Parameters<
            AiActionBuilderService["buildCreateInvestmentTransactions"]
          >
        ) => realBuilder.buildCreateInvestmentTransactions(...args),
      ),
      buildCreateSecurity: jest.fn().mockReturnValue({
        type: "create_security",
        preview: { symbol: "AAPL", securityName: "Apple Inc." },
        descriptor: {
          type: "create_security",
          symbol: "AAPL",
          name: "Apple Inc.",
          securityType: "STOCK",
          exchange: "NASDAQ",
          currencyCode: "USD",
          isFavourite: false,
          quoteProvider: "yahoo",
          msnInstrumentId: null,
        },
      }),
      buildUpdateSecurity: jest.fn().mockReturnValue({
        type: "update_security",
        preview: { symbol: "AAPL" },
        descriptor: {
          type: "update_security",
          securityId: "sec-1",
          securityType: "ETF",
          exchange: "NYSE",
          currencyCode: "USD",
          isFavourite: true,
        },
      }),
      buildDeleteSecurity: jest.fn().mockReturnValue({
        type: "delete_security",
        preview: { symbol: "AAPL", securityName: "Apple Inc." },
        descriptor: { type: "delete_security", securityId: "sec-1" },
      }),
      buildBatchActions: jest.fn().mockReturnValue({
        type: "batch_actions",
        descriptor: { type: "batch_actions" },
      }),
      buildUpdateInvestmentTransaction: jest.fn(
        (
          ...args: Parameters<
            AiActionBuilderService["buildUpdateInvestmentTransaction"]
          >
        ) => realBuilder.buildUpdateInvestmentTransaction(...args),
      ),
      buildDeleteInvestmentTransaction: jest.fn().mockReturnValue({
        type: "delete_investment_transaction",
        descriptor: { type: "delete_investment_transaction" },
      }),
      buildBatchUpdateInvestmentTransactions: jest.fn().mockReturnValue({
        type: "batch_actions",
        descriptor: { type: "batch_actions" },
      }),
      buildBatchDeleteInvestmentTransactions: jest.fn().mockReturnValue({
        type: "batch_actions",
        descriptor: { type: "batch_actions" },
      }),
    };
    actionBuilderRef = actionBuilder;

    tool = new McpInvestmentsTools(
      portfolioService as any,
      investmentTransactionsService as any,
      securitiesService as any,
      securityPrepService as any,
      relayService as any,
      actionBuilder as any,
      accountsService as any,
      new McpWriteLimiter(
        createAuthAttemptCounterMock() as unknown as AuthAttemptCounterService,
      ),
    );

    elicitInput = jest.fn();
    server = {
      registerTool: jest.fn((name, opts, handler) => {
        handlers[name] = handler;
        configs[name] = opts;
      }),
      // confirmWrite() reads the client's advertised capabilities from the
      // session's server and sends the dialog through the request (ctx). The
      // default is no elicitation capability, so writes proceed (matching a
      // client that cannot show a dialog); accept/decline tests override it.
      server: {
        getClientCapabilities: jest.fn().mockReturnValue({}),
      },
    };

    ctx = mcpTestCtx(undefined, { elicitInput });
    tool.register(server as any);
  });

  it("should register 6 tools", () => {
    // get_portfolio_summary, list_investment_transactions, list_capital_gains,
    // lookup_securities, manage_securities, manage_investment_transactions.
    expect(server.registerTool).toHaveBeenCalledTimes(6);
  });

  describe("get_portfolio_summary", () => {
    it("should return error when no user context", async () => {
      ctx.setUser(undefined);
      const result = await handlers["get_portfolio_summary"]({}, ctx);
      expect(result.isError).toBe(true);
    });

    it("should return portfolio summary via shared getLlmSummary", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      portfolioService.getLlmSummary.mockResolvedValue({
        holdingCount: 2,
        totalPortfolioValue: 10000,
        totalGainLoss: 500,
        holdings: [],
        allocation: [],
      });

      const result = await handlers["get_portfolio_summary"]({}, ctx);
      expect(portfolioService.getLlmSummary).toHaveBeenCalledWith(
        "u1",
        undefined,
        { includeLookThrough: false },
      );
      const parsed = result.structuredContent as any;
      expect(parsed.totalPortfolioValue).toBe(10000);
      expect(parsed.totalGainLoss).toBe(500);
    });

    it("resolves accountNames and passes the ids to getLlmSummary", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      accountsService.resolveAccountFilter.mockResolvedValue({
        accountIds: ["acc-1"],
      });
      portfolioService.getLlmSummary.mockResolvedValue({
        holdingCount: 0,
        totalPortfolioValue: 0,
        totalGainLoss: 0,
        holdings: [],
        allocation: [],
      });

      await handlers["get_portfolio_summary"]({ accountNames: ["RRSP"] }, ctx);
      // Closed accounts too: the summary lists one that still holds something.
      expect(accountsService.resolveAccountFilter).toHaveBeenCalledWith(
        "u1",
        ["RRSP"],
        "historical",
      );
      expect(portfolioService.getLlmSummary).toHaveBeenCalledWith(
        "u1",
        ["acc-1"],
        { includeLookThrough: false },
      );
    });

    it("passes on the request for an ID when an open and a closed account share a name", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      const error =
        'Choose an account ID for "RRSP". Open: acc-open. Closed: acc-closed.';
      accountsService.resolveAccountFilter.mockResolvedValue({ error });

      const result = await handlers["get_portfolio_summary"](
        { accountNames: ["RRSP"] },
        ctx,
      );

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(error);
      expect(portfolioService.getLlmSummary).not.toHaveBeenCalled();
    });

    it("returns the country and asset-class look-through when asked", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      portfolioService.getLlmSummary.mockResolvedValue({
        holdingCount: 1,
        totalPortfolioValue: 1000,
        totalGainLoss: 0,
        holdings: [],
        allocation: [],
        lookThrough: {
          totalPortfolioValue: 1000,
          byCountry: {
            items: [{ name: "United States", value: 750, percentage: 75 }],
            unclassifiedValue: 250,
            unclassifiedPercentage: 25,
          },
          byAssetClass: {
            items: [{ name: "Equity", value: 600, percentage: 60 }],
            unclassifiedValue: 400,
            unclassifiedPercentage: 40,
          },
        },
      });

      const result = await handlers["get_portfolio_summary"](
        { includeLookThrough: true },
        ctx,
      );

      expect(portfolioService.getLlmSummary).toHaveBeenCalledWith(
        "u1",
        undefined,
        { includeLookThrough: true },
      );
      const parsed = result.structuredContent as any;
      expect(parsed.lookThrough.byCountry.items[0].name).toBe("United States");
      expect(parsed.lookThrough.byAssetClass.items[0].name).toBe("Equity");
      expect(parsed.lookThrough.byAssetClass.unclassifiedValue).toBe(400);
    });

    it("returns error when getLlmSummary throws", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      portfolioService.getLlmSummary.mockRejectedValue(new Error("fail"));
      const result = await handlers["get_portfolio_summary"]({}, ctx);
      expect(result.isError).toBe(true);
    });

    it("surfaces the resolver's did-you-mean error for an unknown account", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      accountsService.resolveAccountFilter.mockResolvedValue({
        error: "Unknown account: Foo. Did you mean 'RRSP'?",
      });

      const result = await handlers["get_portfolio_summary"](
        { accountNames: ["Foo"] },
        ctx,
      );
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("Unknown account: Foo");
      expect(portfolioService.getLlmSummary).not.toHaveBeenCalled();
    });
  });

  describe("list_investment_transactions", () => {
    it("returns error when no user context", async () => {
      ctx.setUser(undefined);
      const result = await handlers["list_investment_transactions"]({}, ctx);
      expect(result.isError).toBe(true);
    });

    it("delegates to shared getLlmInvestmentTransactions with all filters", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      investmentTransactionsService.getLlmInvestmentTransactions.mockResolvedValue(
        {
          transactionCount: 2,
          totalAmount: 1000,
          totalCommission: 9.99,
          incomeByCurrency: {},
          totalQuantity: 10,
          actionCounts: { BUY: 2 },
          groupedBy: "security",
          groups: [
            {
              key: "AAPL",
              transactionCount: 2,
              totalQuantity: 10,
              totalAmount: 1000,
              totalCommission: 9.99,
              incomeByCurrency: {},
            },
          ],
          transactions: [],
          truncatedTransactionList: false,
        },
      );

      accountsService.resolveAccountFilter.mockResolvedValue({
        accountIds: ["acc-1"],
      });

      const result = await handlers["list_investment_transactions"](
        {
          startDate: "2026-01-01",
          endDate: "2026-03-31",
          accountNames: ["RRSP"],
          symbols: ["AAPL"],
          actions: ["BUY"],
          groupBy: "security",
        },
        ctx,
      );

      expect(accountsService.resolveAccountFilter).toHaveBeenCalledWith(
        "u1",
        ["RRSP"],
        "historical",
      );
      expect(
        investmentTransactionsService.getLlmInvestmentTransactions,
      ).toHaveBeenCalledWith("u1", {
        startDate: "2026-01-01",
        endDate: "2026-03-31",
        accountIds: ["acc-1"],
        symbols: ["AAPL"],
        actions: ["BUY"],
        groupBy: "security",
      });
      const parsed = result.structuredContent as any;
      expect(parsed.transactionCount).toBe(2);
      expect(parsed.groupedBy).toBe("security");
      expect(parsed.groups[0].key).toBe("AAPL");
    });

    it("defaults groupBy to 'security' and leaves other filters undefined when no args provided", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      investmentTransactionsService.getLlmInvestmentTransactions.mockResolvedValue(
        {
          transactionCount: 0,
          totalAmount: 0,
          totalCommission: 0,
          incomeByCurrency: {},
          totalQuantity: 0,
          actionCounts: {},
          groupedBy: null,
          groups: null,
          transactions: [],
          truncatedTransactionList: false,
        },
      );

      await handlers["list_investment_transactions"]({}, ctx);

      expect(
        investmentTransactionsService.getLlmInvestmentTransactions,
      ).toHaveBeenCalledWith("u1", {
        startDate: undefined,
        endDate: undefined,
        accountIds: undefined,
        symbols: undefined,
        actions: undefined,
        groupBy: "security",
      });
    });

    it("returns a safe error on service failure", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      investmentTransactionsService.getLlmInvestmentTransactions.mockRejectedValue(
        new Error("boom"),
      );

      const result = await handlers["list_investment_transactions"]({}, ctx);
      expect(result.isError).toBe(true);
    });
  });

  describe("list_capital_gains", () => {
    it("returns error when no user context", async () => {
      ctx.setUser(undefined);
      const result = await handlers["list_capital_gains"](
        { startDate: "2024-01-01", endDate: "2024-12-31" },
        ctx,
      );
      expect(result.isError).toBe(true);
    });

    it("delegates to shared getLlmCapitalGains with all filters", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      investmentTransactionsService.getLlmCapitalGains.mockResolvedValue({
        startDate: "2024-01-01",
        endDate: "2024-12-31",
        totals: {
          realizedGain: 50,
          unrealizedGain: 100,
          totalCapitalGain: 150,
          currency: "CAD",
          fxComplete: true,
          missingRatePairs: [],
        },
        groupedBy: "security",
        entries: [
          {
            month: null,
            accountName: null,
            symbol: "AAA",
            securityName: "Alpha",
            currency: "CAD",
            startValue: 1000,
            endValue: 1100,
            realizedGain: 50,
            unrealizedGain: 100,
            totalCapitalGain: 150,
          },
        ],
        entryCount: 1,
        truncatedEntryList: false,
      });

      accountsService.resolveAccountFilter.mockResolvedValue({
        accountIds: ["acc-1"],
      });

      const result = await handlers["list_capital_gains"](
        {
          startDate: "2024-01-01",
          endDate: "2024-12-31",
          accountNames: ["RRSP"],
          symbols: ["AAA"],
          groupBy: "security",
        },
        ctx,
      );

      expect(accountsService.resolveAccountFilter).toHaveBeenCalledWith(
        "u1",
        ["RRSP"],
        "historical",
      );
      expect(
        investmentTransactionsService.getLlmCapitalGains,
      ).toHaveBeenCalledWith("u1", {
        startDate: "2024-01-01",
        endDate: "2024-12-31",
        accountIds: ["acc-1"],
        symbols: ["AAA"],
        groupBy: "security",
      });
      const parsed = result.structuredContent as any;
      expect(parsed.totals.totalCapitalGain).toBe(150);
      expect(parsed.entries[0].symbol).toBe("AAA");
    });

    it("defaults groupBy to 'month' when omitted", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      investmentTransactionsService.getLlmCapitalGains.mockResolvedValue({
        startDate: "2024-01-01",
        endDate: "2024-12-31",
        totals: { realizedGain: 0, unrealizedGain: 0, totalCapitalGain: 0 },
        groupedBy: "month",
        entries: [],
        entryCount: 0,
        truncatedEntryList: false,
      });

      await handlers["list_capital_gains"](
        { startDate: "2024-01-01", endDate: "2024-12-31" },
        ctx,
      );

      expect(
        investmentTransactionsService.getLlmCapitalGains,
      ).toHaveBeenCalledWith(
        "u1",
        expect.objectContaining({ groupBy: "month" }),
      );
    });

    it("returns a safe error on service failure", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      investmentTransactionsService.getLlmCapitalGains.mockRejectedValue(
        new Error("boom"),
      );

      const result = await handlers["list_capital_gains"](
        { startDate: "2024-01-01", endDate: "2024-12-31" },
        ctx,
      );
      expect(result.isError).toBe(true);
    });
  });

  describe("lookup_securities", () => {
    it("takes its text as `search` and asks the service by query", async () => {
      // The field is named `search` like every other read tool's text filter.
      // A security scanner flags a parameter named `query` as a SQL-injection
      // shape; nothing here builds SQL, but one name across the read tools is
      // better than an exception to explain.
      ctx.setUser({ userId: "u1", scopes: "read" });
      securitiesService.lookupSecuritiesForLlm.mockResolvedValue({
        query: "apple",
        count: 0,
        candidates: [],
      });

      await handlers["lookup_securities"]({ search: "apple" }, ctx);

      expect(securitiesService.lookupSecuritiesForLlm).toHaveBeenCalledWith(
        "u1",
        { query: "apple", exchange: undefined, provider: undefined },
      );
    });

    describe("exchange (validated, not enumerated: issue #2782)", () => {
      /**
       * Calls the real `lookup_securities` schema through the SDK, as a client
       * would, with a handler that echoes the arguments it was given.
       */
      async function callThroughSdk(args: Record<string, unknown>) {
        const sdkServer = new McpServer(
          { name: "exchange-test", version: "0.0.0" },
          { capabilities: { tools: {} } },
        );
        const received: Array<Record<string, unknown>> = [];
        const { outputSchema: _omitted, ...config } =
          configs["lookup_securities"];
        sdkServer.registerTool("lookup_securities", config, (parsed: any) => {
          received.push(parsed);
          return { content: [{ type: "text" as const, text: "ok" }] };
        });
        const client = new Client(
          { name: "exchange-client", version: "0.0.0" },
          { capabilities: {} },
        );
        const [clientTransport, serverTransport] =
          InMemoryTransport.createLinkedPair();
        await sdkServer.connect(serverTransport);
        await client.connect(clientTransport);
        try {
          const listed = await client.listTools();
          const result = await client.callTool({
            name: "lookup_securities",
            arguments: args,
          });
          return { listed, result, received };
        } finally {
          await client.close();
          await sdkServer.close();
        }
      }

      it("lists no exchange codes in tools/list", async () => {
        const { listed } = await callThroughSdk({ search: "apple" });
        const exchange = (listed.tools[0].inputSchema as any).properties
          .exchange;
        expect(exchange.type).toBe("string");
        expect(exchange).not.toHaveProperty("enum");
      });

      it("refuses an unknown exchange with a tool error naming every valid code", async () => {
        const { result, received } = await callThroughSdk({
          search: "apple",
          exchange: "NYSEE",
        });
        expect(result.isError).toBe(true);
        const text = (result.content as Array<{ text: string }>)[0].text;
        for (const code of ["NYSE", "TSX", "LSE", "Frankfurt", "JSE"]) {
          expect(text).toContain(code);
        }
        expect(received).toEqual([]);
      });

      it("passes a canonical code, and canonicalizes one written in another case", async () => {
        const exact = await callThroughSdk({
          search: "sap",
          exchange: "XETRA",
        });
        expect(exact.result.isError).toBeFalsy();
        expect(exact.received[0].exchange).toBe("XETRA");

        const cased = await callThroughSdk({
          search: "sap",
          exchange: "frankfurt",
        });
        expect(cased.result.isError).toBeFalsy();
        expect(cased.received[0].exchange).toBe("Frankfurt");
      });
    });
  });

  describe("manage_securities", () => {
    const securityPreview = {
      symbol: "AAPL",
      name: "Apple Inc.",
      securityType: "STOCK",
      exchange: "NASDAQ",
      currencyCode: "USD",
      isFavourite: false,
      quoteProvider: "yahoo" as const,
      msnInstrumentId: null,
    };

    const createArgs = { operation: "create", items: [{ query: "AAPL" }] };

    beforeEach(() => {
      securityPrepService.prepareCreateSecuritySingle.mockResolvedValue(
        securityPreview,
      );
      securityPrepService.prepareUpdateSecuritySingle.mockResolvedValue({
        securityId: "sec-1",
        symbol: "AAPL",
        name: "Apple Inc.",
        securityType: "STOCK",
        exchange: "NASDAQ",
        currencyCode: "USD",
        isFavourite: true,
      });
      securityPrepService.prepareDeleteSecuritySingle.mockResolvedValue({
        securityId: "sec-1",
        symbol: "AAPL",
        name: "Apple Inc.",
      });
      securitiesService.create.mockResolvedValue({
        id: "sec-1",
        symbol: "AAPL",
        name: "Apple Inc.",
      });
      securitiesService.update.mockResolvedValue({
        id: "sec-1",
        symbol: "AAPL",
        name: "Apple Inc.",
      });
    });

    it("refuses an unknown exchange on a create item, listing the valid codes", () => {
      const parsed = configs["manage_securities"].inputSchema.safeParse({
        operation: "create",
        items: [{ query: "Shopify", exchange: "TSE" }],
      });
      expect(parsed.success).toBe(false);
      const issue = parsed.error.issues[0];
      expect(issue.path).toEqual(["items", 0, "exchange"]);
      expect(issue.message).toContain("NYSE");
      expect(issue.message).toContain("TSX-V");
    });

    it("accepts a canonical exchange on a create item", () => {
      const parsed = configs["manage_securities"].inputSchema.safeParse({
        operation: "create",
        items: [{ query: "Shopify", exchange: "tsx" }],
      });
      expect(parsed.success).toBe(true);
      expect(parsed.data.items[0].exchange).toBe("TSX");
    });

    describe("list", () => {
      const held = {
        symbol: "XCNS",
        name: "iShares Core Conservative Balanced ETF Portfolio",
        securityType: "ETF",
        exchange: "TSX",
        currencyCode: "CAD",
        isFavourite: false,
        isActive: true,
        quantity: 3728.63344325,
        averageCost: 25.5808,
      };

      it("lists the securities held in the account with only the read scope", async () => {
        ctx.setUser({ userId: "u1", scopes: "read" });
        accountsService.resolveBrokerageByNameOrId.mockResolvedValue({
          match: {
            id: "acc-1",
            name: "CA RRSP - Brokerage",
            currencyCode: "CAD",
          },
          candidates: [],
        });
        securitiesService.listSecuritiesInAccount.mockResolvedValue([held]);

        const result = await handlers["manage_securities"](
          { operation: "list", accountName: "CA RRSP" },
          ctx,
        );

        expect(accountsService.resolveBrokerageByNameOrId).toHaveBeenCalledWith(
          "u1",
          "CA RRSP",
        );
        expect(securitiesService.listSecuritiesInAccount).toHaveBeenCalledWith(
          "u1",
          "acc-1",
          "all",
        );
        expect(result.structuredContent).toMatchObject({
          operation: "list",
          account: "CA RRSP - Brokerage",
          status: "all",
          count: 1,
          securities: [held],
        });
      });

      it("narrows the account's holdings by active state", async () => {
        ctx.setUser({ userId: "u1", scopes: "read" });
        accountsService.resolveBrokerageByNameOrId.mockResolvedValue({
          match: { id: "acc-1", name: "CA RRSP - Brokerage" },
          candidates: [],
        });
        securitiesService.listSecuritiesInAccount.mockResolvedValue([]);

        await handlers["manage_securities"](
          { operation: "list", accountName: "CA RRSP", status: "inactive" },
          ctx,
        );

        expect(securitiesService.listSecuritiesInAccount).toHaveBeenCalledWith(
          "u1",
          "acc-1",
          "inactive",
        );
      });

      it("lists every security, by active state, without an accountName", async () => {
        ctx.setUser({ userId: "u1", scopes: "read" });
        const retired = {
          symbol: "OLD",
          name: "Old Fund",
          securityType: "MUTUAL_FUND",
          exchange: null,
          currencyCode: "CAD",
          isFavourite: false,
          isActive: false,
        };
        securitiesService.listSecuritiesForLlm.mockResolvedValue({
          securities: [retired],
          totalCount: 1,
          truncated: false,
        });

        const result = await handlers["manage_securities"](
          { operation: "list", status: "inactive" },
          ctx,
        );

        expect(result.isError).toBeFalsy();
        expect(securitiesService.listSecuritiesForLlm).toHaveBeenCalledWith(
          "u1",
          "inactive",
        );
        expect(
          accountsService.resolveBrokerageByNameOrId,
        ).not.toHaveBeenCalled();
        expect(result.structuredContent).toMatchObject({
          operation: "list",
          status: "inactive",
          count: 1,
          totalCount: 1,
          truncated: false,
          securities: [retired],
        });
      });

      it("refuses a status outside the enumerated filters", () => {
        expect(
          configs["manage_securities"].inputSchema.safeParse({
            operation: "list",
            status: "deleted",
          }).success,
        ).toBe(false);
      });

      it("accepts the schema with an empty items array", () => {
        expect(
          configs["manage_securities"].inputSchema.safeParse({
            operation: "list",
            accountName: "CA RRSP",
            items: [],
          }).success,
        ).toBe(true);
      });

      it("accepts blank optional fields a form client sends", () => {
        expect(
          configs["manage_securities"].inputSchema.safeParse({
            operation: "list",
            accountName: "CA RRSP",
            items: [],
            approvalMode: "",
          }).success,
        ).toBe(true);
      });

      it("lists every security, active or not, when given neither", async () => {
        ctx.setUser({ userId: "u1", scopes: "read" });
        securitiesService.listSecuritiesForLlm.mockResolvedValue({
          securities: [],
          totalCount: 0,
          truncated: false,
        });
        const result = await handlers["manage_securities"](
          { operation: "list", accountName: "  " },
          ctx,
        );
        expect(result.isError).toBeFalsy();
        expect(securitiesService.listSecuritiesForLlm).toHaveBeenCalledWith(
          "u1",
          "all",
        );
        expect(
          securitiesService.listSecuritiesInAccount,
        ).not.toHaveBeenCalled();
      });

      it("errors on an unknown account", async () => {
        ctx.setUser({ userId: "u1", scopes: "read" });
        accountsService.resolveBrokerageByNameOrId.mockResolvedValue({
          match: undefined,
          candidates: [],
        });
        const result = await handlers["manage_securities"](
          { operation: "list", accountName: "Nope" },
          ctx,
        );
        expect(result.isError).toBe(true);
        expect(
          securitiesService.listSecuritiesInAccount,
        ).not.toHaveBeenCalled();
      });

      it("errors on an ambiguous account naming the candidates", async () => {
        ctx.setUser({ userId: "u1", scopes: "read" });
        accountsService.resolveBrokerageByNameOrId.mockResolvedValue({
          match: undefined,
          candidates: [
            { id: "a", name: "RRSP - Brokerage" },
            { id: "b", name: "RRSP - Brokerage" },
          ],
        });
        const result = await handlers["manage_securities"](
          { operation: "list", accountName: "RRSP" },
          ctx,
        );
        expect(result.isError).toBe(true);
      });
    });

    it("requires items for a write operation", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      const result = await handlers["manage_securities"](
        { operation: "create" },
        ctx,
      );
      expect(result.isError).toBe(true);
    });

    it("returns error when no user context", async () => {
      ctx.setUser(undefined);
      const result = await handlers["manage_securities"](createArgs, ctx);
      expect(result.isError).toBe(true);
    });

    it("requires the write scope", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      const result = await handlers["manage_securities"](createArgs, ctx);
      expect(result.isError).toBe(true);
      expect(
        securityPrepService.prepareCreateSecuritySingle,
      ).not.toHaveBeenCalled();
    });

    it("returns a dry-run preview without persisting", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      securityPrepService.prepareCreateSecurities.mockResolvedValue({
        okPreviews: [securityPreview],
        okRows: [],
        previewRows: [{ status: "ok", symbol: "AAPL" }],
        okIndex: [0],
        skipped: [],
      });

      const result = await handlers["manage_securities"](
        { ...createArgs, dryRun: true },
        ctx,
      );

      expect(securitiesService.create).not.toHaveBeenCalled();
      const parsed = result.structuredContent as any;
      expect(parsed.dryRun).toBe(true);
      expect(parsed.operation).toBe("create");
    });

    it("creates a single security when the client cannot elicit", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });

      const result = await handlers["manage_securities"](createArgs, ctx);

      expect(securitiesService.create).toHaveBeenCalledWith(
        "u1",
        expect.objectContaining({ symbol: "AAPL", name: "Apple Inc." }),
      );
      const parsed = result.structuredContent as any;
      expect(parsed.id).toBe("sec-1");
    });

    it("updates a single security on success", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      const result = await handlers["manage_securities"](
        { operation: "update", items: [{ symbol: "AAPL", isFavourite: true }] },
        ctx,
      );
      expect(securitiesService.update).toHaveBeenCalledWith(
        "u1",
        "sec-1",
        expect.objectContaining({ isFavourite: true }),
      );
      const parsed = result.structuredContent as any;
      expect(parsed.count).toBe(1);
    });

    it("deactivates a security through the update, naming the state in the confirmation", async () => {
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      elicitInput.mockResolvedValue({ action: "accept" });
      ctx.setUser({ userId: "u1", scopes: "write" });
      securityPrepService.prepareUpdateSecuritySingle.mockResolvedValue({
        securityId: "sec-1",
        symbol: "AAPL",
        name: "Apple Inc.",
        securityType: "STOCK",
        exchange: "NASDAQ",
        currencyCode: "USD",
        isFavourite: false,
        isActive: false,
        countryWeightings: null,
        assetWeightings: null,
      });

      await handlers["manage_securities"](
        { operation: "update", items: [{ symbol: "AAPL", isActive: false }] },
        ctx,
      );

      expect(String(elicitInput.mock.calls[0][0].message)).toContain(
        "Status: Inactive",
      );
      expect(
        securityPrepService.prepareUpdateSecuritySingle,
      ).toHaveBeenCalledWith(
        "u1",
        expect.objectContaining({ query: "AAPL", isActive: false }),
      );
      expect(securitiesService.update).toHaveBeenCalledWith(
        "u1",
        "sec-1",
        expect.objectContaining({ isActive: false }),
      );
    });

    it.each([
      ["one edit", 1, "bulk"],
      ["a batch", 2, "bulk"],
      ["a batch asked one by one", 2, "individual"],
    ])(
      "warns that a GIC loses its terms before %s is approved",
      async (_name, count, approvalMode) => {
        server.server.getClientCapabilities.mockReturnValue({
          elicitation: { form: {} },
        });
        elicitInput.mockResolvedValue({ action: "accept" });
        ctx.setUser({ userId: "u1", scopes: "write" });
        const preview = {
          securityId: "sec-1",
          symbol: "SAMPLE-1",
          name: "Sample GIC",
          securityType: "ETF",
          exchange: null,
          currencyCode: "CAD",
          isFavourite: false,
          countryWeightings: null,
          assetWeightings: null,
          deletesTermDeposit: true,
        };
        const kept = {
          ...preview,
          securityId: "sec-2",
          symbol: "KEPT",
          deletesTermDeposit: undefined,
        };
        securityPrepService.prepareUpdateSecuritySingle.mockResolvedValue(
          preview,
        );
        securityPrepService.prepareUpdateSecurities.mockResolvedValue({
          okPreviews: [preview, kept],
          okRows: [],
          previewRows: [],
          okIndex: [0, 1],
          skipped: [],
        });
        // The builder is mocked here; its own spec holds that it copies the flag.
        for (const { symbol, deletesTermDeposit } of [preview, kept]) {
          actionBuilderRef.buildUpdateSecurity.mockReturnValueOnce({
            type: "update_security",
            descriptor: { type: "update_security", securityId: symbol },
            preview: { symbol, securityCurrency: "CAD", deletesTermDeposit },
          });
        }

        await handlers["manage_securities"](
          {
            operation: "update",
            approvalMode,
            items: [
              { symbol: "SAMPLE-1", securityType: "ETF" },
              { symbol: "KEPT", securityType: "ETF" },
            ].slice(0, count),
          },
          ctx,
        );

        const asked = JSON.stringify(elicitInput.mock.calls);
        expect(asked).toMatch(/Warning: this deletes the/);
        expect(asked.match(/Warning/g)).toHaveLength(1);
      },
    );

    it("leaves the active state alone when the update does not name it", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      await handlers["manage_securities"](
        { operation: "update", items: [{ symbol: "AAPL", isFavourite: true }] },
        ctx,
      );
      const dto = securitiesService.update.mock.calls[0][2];
      expect(dto).not.toHaveProperty("isActive");
    });

    it('reads a form client\'s "false" for isActive as a boolean', () => {
      const parsed = configs["manage_securities"].inputSchema.safeParse({
        operation: "update",
        items: [{ symbol: "AAPL", isActive: "false" }],
      });
      expect(parsed.success).toBe(true);
      expect(parsed.data.items[0].isActive).toBe(false);
    });

    it("forwards a manual asset allocation on update", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      securityPrepService.prepareUpdateSecuritySingle.mockResolvedValue({
        securityId: "sec-1",
        symbol: "VBAL",
        name: "Vanguard Balanced ETF",
        securityType: "ETF",
        exchange: "TSX",
        currencyCode: "CAD",
        isFavourite: false,
        countryWeightings: null,
        // The prep service has already converted percentages to decimals.
        assetWeightings: [
          { name: "Equity", weight: 0.6 },
          { name: "Fixed Income", weight: 0.4 },
        ],
      });

      await handlers["manage_securities"](
        {
          operation: "update",
          items: [
            {
              symbol: "VBAL",
              assetWeightings: [
                { name: "Equity", weight: 60 },
                { name: "Fixed Income", weight: 40 },
              ],
            },
          ],
        },
        ctx,
      );

      // The tool passes the row through to the shared prep service...
      expect(
        securityPrepService.prepareUpdateSecuritySingle,
      ).toHaveBeenCalledWith(
        "u1",
        expect.objectContaining({
          assetWeightings: [
            { name: "Equity", weight: 60 },
            { name: "Fixed Income", weight: 40 },
          ],
        }),
      );
      // ...and commits the resolved decimals.
      expect(securitiesService.update).toHaveBeenCalledWith(
        "u1",
        "sec-1",
        expect.objectContaining({
          assetWeightings: [
            { name: "Equity", weight: 0.6 },
            { name: "Fixed Income", weight: 0.4 },
          ],
        }),
      );
    });

    it("deletes a single security on success", async () => {
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      elicitInput.mockResolvedValue({ action: "accept" });
      ctx.setUser({ userId: "u1", scopes: "write" });
      const result = await handlers["manage_securities"](
        { operation: "delete", items: [{ symbol: "AAPL" }] },
        ctx,
      );
      expect(securitiesService.remove).toHaveBeenCalledWith("u1", "sec-1");
      const parsed = result.structuredContent as any;
      expect(parsed.deleted).toBe(true);
    });

    it("surfaces a 4xx lookup failure to the caller", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      securityPrepService.prepareCreateSecuritySingle.mockRejectedValue(
        new BadRequestException('No security found matching "ZZZZ".'),
      );

      const result = await handlers["manage_securities"](
        { operation: "create", items: [{ query: "ZZZZ" }] },
        ctx,
      );

      expect(result.isError).toBe(true);
      expect(securitiesService.create).not.toHaveBeenCalled();
    });

    it("shows the web-chat card via relay instead of persisting", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      relayService.emitPendingAction.mockResolvedValue(true);

      const result = await handlers["manage_securities"](createArgs, ctx);

      expect(relayService.emitPendingAction).toHaveBeenCalled();
      expect(securitiesService.create).not.toHaveBeenCalled();
      const parsed = result.structuredContent as any;
      expect(parsed.status).toBe("preview_shown");
    });

    it("creates multiple securities as one bulk card via confirmation", async () => {
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      elicitInput.mockResolvedValue({ action: "accept" });
      ctx.setUser({ userId: "u1", scopes: "write" });
      securityPrepService.prepareCreateSecurities.mockResolvedValue({
        okPreviews: [securityPreview, { ...securityPreview, symbol: "MSFT" }],
        okRows: [{ symbol: "AAPL" }, { symbol: "MSFT" }],
        previewRows: [
          { status: "ok", symbol: "AAPL" },
          { status: "ok", symbol: "MSFT" },
        ],
        okIndex: [0, 1],
        skipped: [],
      });

      const result = await handlers["manage_securities"](
        { operation: "create", items: [{ query: "AAPL" }, { query: "MSFT" }] },
        ctx,
      );

      expect(actionBuilderRef.buildBatchActions).toHaveBeenCalledWith(
        "u1",
        "create_security",
        expect.any(Array),
        expect.any(Array),
      );
      expect(securitiesService.create).toHaveBeenCalledTimes(2);
      const parsed = result.structuredContent as any;
      expect(parsed.count).toBe(2);
    });

    it("bulk-updates multiple securities via confirmation", async () => {
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      elicitInput.mockResolvedValue({ action: "accept" });
      ctx.setUser({ userId: "u1", scopes: "write" });
      securityPrepService.prepareUpdateSecurities.mockResolvedValue({
        okPreviews: [
          {
            securityId: "s1",
            symbol: "AAPL",
            name: "Apple",
            securityType: "ETF",
            exchange: "NYSE",
            currencyCode: "USD",
            isFavourite: true,
          },
          {
            securityId: "s2",
            symbol: "MSFT",
            name: "Microsoft",
            securityType: "ETF",
            exchange: "NYSE",
            currencyCode: "USD",
            isFavourite: true,
          },
        ],
        okRows: [
          {
            securityId: "s1",
            securityType: "ETF",
            exchange: "NYSE",
            currencyCode: "USD",
            isFavourite: true,
          },
          {
            securityId: "s2",
            securityType: "ETF",
            exchange: "NYSE",
            currencyCode: "USD",
            isFavourite: true,
          },
        ],
        previewRows: [
          { status: "ok", symbol: "AAPL" },
          { status: "ok", symbol: "MSFT" },
        ],
        okIndex: [0, 1],
        skipped: [],
      });

      const result = await handlers["manage_securities"](
        {
          operation: "update",
          items: [
            { symbol: "AAPL", isFavourite: true },
            { symbol: "MSFT", isFavourite: true },
          ],
        },
        ctx,
      );

      expect(securitiesService.update).toHaveBeenCalledTimes(2);
      expect((result.structuredContent as any).count).toBe(2);
    });

    it("bulk-deletes multiple securities via confirmation", async () => {
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      elicitInput.mockResolvedValue({ action: "accept" });
      ctx.setUser({ userId: "u1", scopes: "write" });
      securityPrepService.prepareDeleteSecurities.mockResolvedValue({
        okPreviews: [
          { securityId: "s1", symbol: "AAPL", name: "Apple" },
          { securityId: "s2", symbol: "MSFT", name: "Microsoft" },
        ],
        okRows: [{ securityId: "s1" }, { securityId: "s2" }],
        previewRows: [
          { status: "ok", symbol: "AAPL" },
          { status: "ok", symbol: "MSFT" },
        ],
        okIndex: [0, 1],
        skipped: [],
      });

      const result = await handlers["manage_securities"](
        {
          operation: "delete",
          items: [{ symbol: "AAPL" }, { symbol: "MSFT" }],
        },
        ctx,
      );

      expect(securitiesService.remove).toHaveBeenCalledTimes(2);
      expect((result.structuredContent as any).count).toBe(2);
    });

    it("individual mode commits one security card per item (non-relay)", async () => {
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      elicitInput.mockResolvedValue({ action: "accept" });
      ctx.setUser({ userId: "u1", scopes: "write" });
      securityPrepService.prepareCreateSecurities.mockResolvedValue({
        okPreviews: [securityPreview, { ...securityPreview, symbol: "MSFT" }],
        okRows: [{ symbol: "AAPL" }, { symbol: "MSFT" }],
        previewRows: [
          { status: "ok", symbol: "AAPL" },
          { status: "ok", symbol: "MSFT" },
        ],
        okIndex: [0, 1],
        skipped: [],
      });

      const result = await handlers["manage_securities"](
        {
          operation: "create",
          items: [{ query: "AAPL" }, { query: "MSFT" }],
          approvalMode: "individual",
        },
        ctx,
      );

      expect(securitiesService.create).toHaveBeenCalledTimes(2);
      expect((result.structuredContent as any).count).toBe(2);
    });

    it("individual mode updates each security (non-relay commit)", async () => {
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      elicitInput.mockResolvedValue({ action: "accept" });
      ctx.setUser({ userId: "u1", scopes: "write" });
      securityPrepService.prepareUpdateSecurities.mockResolvedValue({
        okPreviews: [
          {
            securityId: "s1",
            symbol: "AAPL",
            name: "Apple",
            securityType: "ETF",
            exchange: "NYSE",
            currencyCode: "USD",
            isFavourite: true,
          },
          {
            securityId: "s2",
            symbol: "MSFT",
            name: "Microsoft",
            securityType: "ETF",
            exchange: "NYSE",
            currencyCode: "USD",
            isFavourite: true,
          },
        ],
        okRows: [],
        previewRows: [
          { status: "ok", symbol: "AAPL" },
          { status: "ok", symbol: "MSFT" },
        ],
        okIndex: [0, 1],
        skipped: [],
      });

      await handlers["manage_securities"](
        {
          operation: "update",
          items: [
            { symbol: "AAPL", isFavourite: true },
            { symbol: "MSFT", isFavourite: true },
          ],
          approvalMode: "individual",
        },
        ctx,
      );
      expect(securitiesService.update).toHaveBeenCalledTimes(2);
    });

    it("individual mode deletes each security (non-relay commit)", async () => {
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      elicitInput.mockResolvedValue({ action: "accept" });
      ctx.setUser({ userId: "u1", scopes: "write" });
      securityPrepService.prepareDeleteSecurities.mockResolvedValue({
        okPreviews: [
          { securityId: "s1", symbol: "AAPL", name: "Apple" },
          { securityId: "s2", symbol: "MSFT", name: "Microsoft" },
        ],
        okRows: [],
        previewRows: [
          { status: "ok", symbol: "AAPL" },
          { status: "ok", symbol: "MSFT" },
        ],
        okIndex: [0, 1],
        skipped: [],
      });

      await handlers["manage_securities"](
        {
          operation: "delete",
          items: [{ symbol: "AAPL" }, { symbol: "MSFT" }],
          approvalMode: "individual",
        },
        ctx,
      );
      expect(securitiesService.remove).toHaveBeenCalledTimes(2);
    });

    it("declines a single update without writing", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      elicitInput.mockResolvedValue({ action: "decline" });

      const result = await handlers["manage_securities"](
        { operation: "update", items: [{ symbol: "AAPL", isFavourite: true }] },
        ctx,
      );
      expect(securitiesService.update).not.toHaveBeenCalled();
      expect(result.isError).toBe(true);
    });

    it("single update/delete go through the relay when relayed", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      relayService.emitPendingAction.mockResolvedValue(true);

      const upd = await handlers["manage_securities"](
        { operation: "update", items: [{ symbol: "AAPL", isFavourite: true }] },
        ctx,
      );
      const del = await handlers["manage_securities"](
        { operation: "delete", items: [{ symbol: "AAPL" }] },
        ctx,
      );
      expect(securitiesService.update).not.toHaveBeenCalled();
      expect(securitiesService.remove).not.toHaveBeenCalled();
      expect((upd.structuredContent as any).status).toBe("preview_shown");
      expect((del.structuredContent as any).status).toBe("preview_shown");
    });

    it("bulk update/delete go through the relay when relayed", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      relayService.emitPendingAction.mockResolvedValue(true);
      const okPrev = {
        okPreviews: [
          {
            securityId: "s1",
            symbol: "AAPL",
            name: "Apple",
            securityType: "ETF",
            exchange: "NYSE",
            currencyCode: "USD",
            isFavourite: true,
          },
          {
            securityId: "s2",
            symbol: "MSFT",
            name: "MS",
            securityType: "ETF",
            exchange: "NYSE",
            currencyCode: "USD",
            isFavourite: true,
          },
        ],
        okRows: [{ securityId: "s1" }, { securityId: "s2" }],
        previewRows: [{ status: "ok" }, { status: "ok" }],
        okIndex: [0, 1],
        skipped: [{ index: 2, reason: "x" }],
      };
      securityPrepService.prepareUpdateSecurities.mockResolvedValue(okPrev);
      securityPrepService.prepareDeleteSecurities.mockResolvedValue(okPrev);

      const upd = await handlers["manage_securities"](
        {
          operation: "update",
          items: [{ symbol: "AAPL" }, { symbol: "MSFT" }],
        },
        ctx,
      );
      const del = await handlers["manage_securities"](
        {
          operation: "delete",
          items: [{ symbol: "AAPL" }, { symbol: "MSFT" }],
        },
        ctx,
      );
      expect(securitiesService.update).not.toHaveBeenCalled();
      expect(securitiesService.remove).not.toHaveBeenCalled();
      expect((upd.structuredContent as any).status).toBe("preview_shown");
      expect((del.structuredContent as any).status).toBe("preview_shown");
    });

    it("dry-run previews update and delete without writing", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      securityPrepService.prepareUpdateSecurities.mockResolvedValue({
        okPreviews: [],
        okRows: [],
        previewRows: [{ status: "ok", symbol: "AAPL" }],
        okIndex: [],
        skipped: [],
      });
      securityPrepService.prepareDeleteSecurities.mockResolvedValue({
        okPreviews: [],
        okRows: [],
        previewRows: [{ status: "ok", symbol: "AAPL" }],
        okIndex: [],
        skipped: [],
      });

      const upd = await handlers["manage_securities"](
        {
          operation: "update",
          items: [{ symbol: "AAPL", isFavourite: true }],
          dryRun: true,
        },
        ctx,
      );
      const del = await handlers["manage_securities"](
        { operation: "delete", items: [{ symbol: "AAPL" }], dryRun: true },
        ctx,
      );

      expect(securitiesService.update).not.toHaveBeenCalled();
      expect(securitiesService.remove).not.toHaveBeenCalled();
      expect((upd.structuredContent as any).operation).toBe("update");
      expect((del.structuredContent as any).operation).toBe("delete");
    });
  });
  describe("manage_investment_transactions", () => {
    const createArgs = {
      operation: "create",
      items: [
        {
          accountName: "Brokerage",
          action: "BUY",
          date: "2026-01-15",
          security: "AAPL",
          quantity: 10,
          price: 150,
        },
      ],
    };
    const createPreview = {
      accountId: "a1",
      accountName: "Brokerage",
      accountCurrency: "USD",
      action: "BUY",
      transactionDate: "2026-01-15",
      securityId: "sec-1",
      symbol: "AAPL",
      securityName: "Apple Inc.",
      securityCurrency: "USD",
      quantity: 10,
      price: 150,
      commission: 0,
      totalAmount: 1500,
      exchangeRate: 1,
      fundingAccountId: null,
      cashAccountName: "Brokerage Cash",
      cashCurrency: "USD",
      cashAmount: -1500,
      description: null,
    };

    it("returns error when no user context", async () => {
      ctx.setUser(undefined);
      const result = await handlers["manage_investment_transactions"](
        createArgs,
        ctx,
      );
      expect(result.isError).toBe(true);
    });

    it("requires the write scope", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      const result = await handlers["manage_investment_transactions"](
        createArgs,
        ctx,
      );
      expect(result.isError).toBe(true);
      expect(
        investmentTransactionsService.prepareCreateInvestmentSingle,
      ).not.toHaveBeenCalled();
    });

    it("creates a single transaction (name resolved internally) when the client cannot elicit", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      investmentTransactionsService.prepareCreateInvestmentSingle.mockResolvedValue(
        createPreview,
      );
      investmentTransactionsService.create.mockResolvedValue({
        id: "inv-1",
        transactionDate: "2026-01-15",
      });

      const result = await handlers["manage_investment_transactions"](
        createArgs,
        ctx,
      );

      expect(
        investmentTransactionsService.prepareCreateInvestmentSingle,
      ).toHaveBeenCalledWith(
        "u1",
        expect.objectContaining({
          accountName: "Brokerage",
          securityQuery: "AAPL",
        }),
      );
      expect(investmentTransactionsService.create).toHaveBeenCalled();
      const parsed = result.structuredContent as any;
      expect(parsed.id).toBe("inv-1");
      expect(parsed.count).toBe(1);
    });

    it("forwards the series code to the prep and the resolved series to the write (INV-BOND-007)", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      investmentTransactionsService.prepareCreateInvestmentSingle.mockResolvedValue(
        {
          ...createPreview,
          bondInstrumentId: "11111111-1111-5111-8111-111111111111",
          bondSeriesCode: "EDO1036",
        },
      );
      investmentTransactionsService.create.mockResolvedValue({
        id: "inv-1",
        transactionDate: "2026-01-15",
      });

      await handlers["manage_investment_transactions"](
        {
          operation: "create",
          items: [{ ...createArgs.items[0], bondSeriesCode: "EDO1036" }],
        },
        ctx,
      );

      expect(
        investmentTransactionsService.prepareCreateInvestmentSingle,
      ).toHaveBeenCalledWith(
        "u1",
        expect.objectContaining({ bondSeriesCode: "EDO1036" }),
      );
      expect(investmentTransactionsService.create).toHaveBeenCalledWith(
        "u1",
        expect.objectContaining({
          bondInstrumentId: "11111111-1111-5111-8111-111111111111",
        }),
      );
    });

    it("sends no series for a row that is not a bond", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      investmentTransactionsService.prepareCreateInvestmentSingle.mockResolvedValue(
        createPreview,
      );
      investmentTransactionsService.create.mockResolvedValue({
        id: "inv-1",
        transactionDate: "2026-01-15",
      });
      await handlers["manage_investment_transactions"](createArgs, ctx);
      expect(
        investmentTransactionsService.create.mock.calls[0][1].bondInstrumentId,
      ).toBeUndefined();
    });

    it("forwards an explicit exchangeRate to the create prep (issue #744)", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      investmentTransactionsService.prepareCreateInvestmentSingle.mockResolvedValue(
        createPreview,
      );
      investmentTransactionsService.create.mockResolvedValue({
        id: "inv-1",
        transactionDate: "2026-01-15",
      });

      await handlers["manage_investment_transactions"](
        {
          operation: "create",
          items: [{ ...createArgs.items[0], exchangeRate: 4.2514 }],
        },
        ctx,
      );

      expect(
        investmentTransactionsService.prepareCreateInvestmentSingle,
      ).toHaveBeenCalledWith(
        "u1",
        expect.objectContaining({ exchangeRate: 4.2514 }),
      );
    });

    it("surfaces an unknown-account error from the single create prep", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      investmentTransactionsService.prepareCreateInvestmentSingle.mockRejectedValue(
        new BadRequestException("Unknown account: Nope."),
      );

      const result = await handlers["manage_investment_transactions"](
        createArgs,
        ctx,
      );
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("Unknown account");
    });

    it("shows a relay card for a single create without writing", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      relayService.emitPendingAction.mockResolvedValue(true);
      investmentTransactionsService.prepareCreateInvestmentSingle.mockResolvedValue(
        createPreview,
      );

      const result = await handlers["manage_investment_transactions"](
        createArgs,
        ctx,
      );

      expect(relayService.emitPendingAction).toHaveBeenCalled();
      expect(investmentTransactionsService.create).not.toHaveBeenCalled();
      const parsed = result.structuredContent as any;
      expect(parsed.status).toBe("preview_shown");
    });

    it("does not create a single transaction when the confirmation is declined", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      elicitInput.mockResolvedValue({ action: "decline" });
      investmentTransactionsService.prepareCreateInvestmentSingle.mockResolvedValue(
        createPreview,
      );

      const result = await handlers["manage_investment_transactions"](
        createArgs,
        ctx,
      );

      expect(elicitInput).toHaveBeenCalled();
      expect(investmentTransactionsService.create).not.toHaveBeenCalled();
      expect(result.isError).toBe(true);
    });

    it("blocks a single create when the daily write limit is exhausted", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      investmentTransactionsService.prepareCreateInvestmentSingle.mockResolvedValue(
        createPreview,
      );
      (tool as any).writeLimiter.checkLimit = jest
        .fn()
        .mockResolvedValue({ allowed: false, currentCount: 500, limit: 500 });

      const result = await handlers["manage_investment_transactions"](
        createArgs,
        ctx,
      );
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("Daily write limit");
      expect(investmentTransactionsService.create).not.toHaveBeenCalled();
    });

    it("creates a bulk batch in one card and maps skip indices back", async () => {
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      elicitInput.mockResolvedValue({ action: "accept" });
      ctx.setUser({ userId: "u1", scopes: "write" });
      investmentTransactionsService.prepareCreateInvestmentBulk.mockResolvedValue(
        {
          okPreviews: [createPreview, { ...createPreview, action: "SELL" }],
          okIndex: [0, 2],
          previewRows: [{ status: "ok" }, { status: "ok" }],
          skipped: [{ index: 1, reason: "Unknown account: Ghost" }],
        },
      );
      investmentTransactionsService.createBulk.mockResolvedValue({
        created: [{ id: "i1" }],
        skipped: [{ index: 1, reason: "Oversell" }],
      });

      const result = await handlers["manage_investment_transactions"](
        {
          operation: "create",
          items: [
            {
              accountName: "Brokerage",
              action: "BUY",
              date: "2026-01-15",
              security: "AAPL",
              quantity: 1,
              price: 1,
            },
            {
              accountName: "Brokerage",
              action: "BUY",
              date: "2026-01-15",
              security: "AAPL",
              quantity: 1,
              price: 1,
            },
            {
              accountName: "Brokerage",
              action: "SELL",
              date: "2026-01-16",
              security: "AAPL",
              quantity: 1,
              price: 1,
            },
            ...Array.from({ length: 3 }, () => ({
              accountName: "Brokerage",
              action: "BUY",
              date: "2026-01-17",
              security: "AAPL",
              quantity: 1,
              price: 1,
            })),
          ],
        },
        ctx,
      );

      const parsed = result.structuredContent as any;
      expect(parsed.ids).toEqual(["i1"]);
      expect(parsed.count).toBe(1);
      // original skip (index 1) plus createBulk skip mapped via okIndex[1] = 2.
      expect(parsed.skipped).toEqual(
        expect.arrayContaining([
          { index: 1, reason: "Unknown account: Ghost" },
          { index: 2, reason: "Oversell" },
        ]),
      );
    });

    it("errors when no bulk create row could be prepared", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      investmentTransactionsService.prepareCreateInvestmentBulk.mockResolvedValue(
        { okPreviews: [], okIndex: [], previewRows: [], skipped: [] },
      );
      const result = await handlers["manage_investment_transactions"](
        {
          operation: "create",
          items: [
            { accountName: "x", action: "BUY", date: "2026-01-15" },
            { accountName: "y", action: "BUY", date: "2026-01-15" },
          ],
        },
        ctx,
      );
      expect(result.isError).toBe(true);
      expect(investmentTransactionsService.createBulk).not.toHaveBeenCalled();
    });

    it("emits individual cards for a bulk create in individual mode (relay)", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      relayService.emitPendingAction.mockResolvedValue(true);
      investmentTransactionsService.prepareCreateInvestmentBulk.mockResolvedValue(
        {
          okPreviews: [createPreview, createPreview],
          okIndex: [0, 1],
          previewRows: [{ status: "ok" }, { status: "ok" }],
          skipped: [],
        },
      );

      const result = await handlers["manage_investment_transactions"](
        {
          operation: "create",
          approvalMode: "individual",
          items: [
            {
              accountName: "Brokerage",
              action: "BUY",
              date: "2026-01-15",
              security: "AAPL",
              quantity: 1,
              price: 1,
            },
            {
              accountName: "Brokerage",
              action: "BUY",
              date: "2026-01-15",
              security: "AAPL",
              quantity: 1,
              price: 1,
            },
          ],
        },
        ctx,
      );

      // One card per ok row, all emitted to the web chat.
      expect(relayService.emitPendingAction).toHaveBeenCalledTimes(2);
      const parsed = result.structuredContent as any;
      expect(parsed.status).toBe("preview_shown");
    });

    describe("charge lines and the income category (docs/specs/investment-charges.md section 7.4)", () => {
      const twoLines = [
        { kind: "FEE", amount: 4.95, categoryId: "cat-fee", memo: null },
        { kind: "TAX", amount: 15, categoryId: null, memo: "FTT" },
      ];
      const tradePreview = {
        ...createPreview,
        commission: 19.95,
        totalAmount: 1519.95,
        cashAmount: -1519.95,
        grossAmount: null,
        chargeLines: [
          { ...twoLines[0], categoryName: "Brokerage" },
          { ...twoLines[1], categoryName: null },
        ],
        incomeCategoryName: null,
        statedCharges: twoLines,
      };
      const dividendPreview = {
        ...createPreview,
        action: "DIVIDEND",
        quantity: null,
        price: 10,
        commission: 1.5,
        totalAmount: 8.5,
        cashAmount: 8.5,
        grossAmount: 10,
        chargeLines: [
          {
            kind: "TAX",
            amount: 1.5,
            categoryId: "cat-wht",
            categoryName: "Withholding",
            memo: null,
          },
        ],
        incomeCategoryName: "Dividends",
        statedCharges: [
          { kind: "TAX", amount: 1.5, categoryId: "cat-wht", memo: null },
        ],
        statedIncomeCategoryId: "cat-div",
      };
      const accept = () => {
        server.server.getClientCapabilities.mockReturnValue({
          elicitation: { form: {} },
        });
        elicitInput.mockResolvedValue({ action: "accept" });
        ctx.setUser({ userId: "u1", scopes: "write" });
      };

      it("takes the lines and the income category in the input schema", () => {
        const shape =
          configs["manage_investment_transactions"].inputSchema.shape.items
            .element.shape;
        expect(shape.charges).toBeDefined();
        expect(shape.incomeCategory).toBeDefined();
        expect(
          shape.charges.safeParse([{ kind: "LEVY", amount: 1 }]).success,
        ).toBe(false);
        expect(
          shape.charges.safeParse(
            Array.from({ length: 21 }, () => ({ kind: "FEE", amount: 1 })),
          ).success,
        ).toBe(false);
      });

      it("a trade with two lines: the prep gets the named lines, the dialog lists them, the write stores what the card signed", async () => {
        accept();
        investmentTransactionsService.prepareCreateInvestmentSingle.mockResolvedValue(
          tradePreview,
        );
        investmentTransactionsService.create.mockResolvedValue({
          id: "i1",
          transactionDate: "2026-01-15",
        });
        const charges = [
          { kind: "FEE", amount: 4.95, category: "Brokerage" },
          { kind: "TAX", amount: 15, memo: "FTT" },
        ];
        await handlers["manage_investment_transactions"](
          {
            operation: "create",
            items: [{ ...createArgs.items[0], charges }],
          },
          ctx,
        );
        expect(
          investmentTransactionsService.prepareCreateInvestmentSingle,
        ).toHaveBeenCalledWith("u1", expect.objectContaining({ charges }));
        const message = elicitInput.mock.calls[0][0].message as string;
        expect(message).toContain("Fee: 4.95 (Brokerage)");
        expect(message).toContain("Tax: 15 (FTT)");
        expect(investmentTransactionsService.create).toHaveBeenCalledWith(
          "u1",
          expect.objectContaining({ commission: 19.95, charges: twoLines }),
        );
      });

      it("a dividend with a tax: the dialog shows the gross and the income category, the write gets both", async () => {
        accept();
        investmentTransactionsService.prepareCreateInvestmentSingle.mockResolvedValue(
          dividendPreview,
        );
        investmentTransactionsService.create.mockResolvedValue({ id: "i1" });
        await handlers["manage_investment_transactions"](
          {
            operation: "create",
            items: [
              {
                accountName: "Brokerage",
                action: "DIVIDEND",
                date: "2026-01-15",
                security: "AAPL",
                price: 10,
                charges: [
                  { kind: "TAX", amount: 1.5, category: "Withholding" },
                ],
                incomeCategory: "Dividends",
              },
            ],
          },
          ctx,
        );
        expect(
          investmentTransactionsService.prepareCreateInvestmentSingle,
        ).toHaveBeenCalledWith(
          "u1",
          expect.objectContaining({ incomeCategory: "Dividends" }),
        );
        const message = elicitInput.mock.calls[0][0].message as string;
        expect(message).toContain("Gross: 10");
        expect(message).toContain("Income category: Dividends");
        expect(investmentTransactionsService.create).toHaveBeenCalledWith(
          "u1",
          expect.objectContaining({
            charges: dividendPreview.statedCharges,
            incomeCategoryId: "cat-div",
          }),
        );
      });

      it("a refused category writes nothing", async () => {
        accept();
        investmentTransactionsService.prepareCreateInvestmentSingle.mockRejectedValue(
          new BadRequestException(
            "Dividends is not an Expense category; a fee or a tax takes only an Expense category",
          ),
        );
        const result = await handlers["manage_investment_transactions"](
          {
            operation: "create",
            items: [
              {
                ...createArgs.items[0],
                charges: [{ kind: "FEE", amount: 1, category: "Dividends" }],
              },
            ],
          },
          ctx,
        );
        expect(result.isError).toBe(true);
        expect(investmentTransactionsService.create).not.toHaveBeenCalled();
        expect(elicitInput).not.toHaveBeenCalled();
      });

      it("a bulk create carries every row's lines to createBulk", async () => {
        accept();
        investmentTransactionsService.prepareCreateInvestmentBulk.mockResolvedValue(
          {
            okPreviews: Array(6).fill(tradePreview),
            okIndex: [0, 1, 2, 3, 4, 5],
            previewRows: [],
            skipped: [],
          },
        );
        investmentTransactionsService.createBulk.mockResolvedValue({
          created: [],
          skipped: [],
        });
        await handlers["manage_investment_transactions"](
          {
            operation: "create",
            items: Array(6).fill(createArgs.items[0]),
          },
          ctx,
        );
        expect(investmentTransactionsService.createBulk).toHaveBeenCalledWith(
          "u1",
          Array(6).fill(expect.objectContaining({ charges: twoLines })),
        );
      });

      it("an edit replaces the lines and clears the income category", async () => {
        accept();
        investmentTransactionsService.prepareUpdateInvestmentSingle.mockResolvedValue(
          {
            ...dividendPreview,
            transactionId: "it1",
            statedIncomeCategoryId: null,
          },
        );
        investmentTransactionsService.update.mockResolvedValue({ id: "it1" });
        await handlers["manage_investment_transactions"](
          {
            operation: "update",
            items: [
              {
                transactionId: "it1",
                charges: [{ kind: "TAX", amount: 1.5 }],
                incomeCategory: null,
              },
            ],
          },
          ctx,
        );
        expect(
          investmentTransactionsService.prepareUpdateInvestmentSingle,
        ).toHaveBeenCalledWith(
          "u1",
          expect.objectContaining({
            transactionId: "it1",
            charges: [{ kind: "TAX", amount: 1.5 }],
            incomeCategory: null,
          }),
        );
        expect(investmentTransactionsService.update).toHaveBeenCalledWith(
          "u1",
          "it1",
          expect.objectContaining({
            charges: dividendPreview.statedCharges,
            incomeCategoryId: null,
          }),
        );
      });
    });

    describe("the quantity line of the confirmation (SSH-7)", () => {
      const splitPreview = {
        ...createPreview,
        action: "SPLIT",
        quantity: 5,
        price: null,
        commission: 0,
        cashAccountName: null,
        cashAmount: null,
      };

      const confirmationText = async (
        operation: "create" | "update",
        preview: Record<string, unknown>,
      ): Promise<string> => {
        ctx.setUser({ userId: "u1", scopes: "write" });
        server.server.getClientCapabilities.mockReturnValue({
          elicitation: { form: {} },
        });
        elicitInput.mockResolvedValue({ action: "decline" });
        const item = { quantity: preview.quantity };
        if (operation === "create") {
          investmentTransactionsService.prepareCreateInvestmentSingle.mockResolvedValue(
            preview,
          );
        } else {
          investmentTransactionsService.prepareUpdateInvestmentSingle.mockResolvedValue(
            { ...preview, transactionId: "it1" },
          );
        }
        await handlers["manage_investment_transactions"](
          {
            operation,
            items: [
              operation === "create"
                ? { ...createArgs.items[0], action: preview.action, ...item }
                : { transactionId: "it1", ...item },
            ],
          },
          ctx,
        );
        return elicitInput.mock.calls[0][0].message as string;
      };

      it.each(["create", "update"] as const)(
        "asks a person to confirm a SPLIT by its ratio on %s, not as a share count",
        async (operation) => {
          const message = await confirmationText(operation, splitPreview);
          expect(message).toContain("Type: SPLIT");
          expect(message).toContain("Split ratio (new:old): 5:1");
          expect(message).not.toContain("Quantity:");
        },
      );

      it.each(["create", "update"] as const)(
        "shows a cost basis adjustment as the change and the basis before and after on %s (#3344)",
        async (operation) => {
          const message = await confirmationText(operation, {
            ...createPreview,
            action: "ADJUST_COST_BASIS",
            quantity: null,
            price: null,
            commission: 0,
            cashAccountName: null,
            cashAmount: null,
            basisAdjustment: -500,
            costBasisBefore: 10500,
            costBasisAfter: 10000,
          });
          expect(message).toContain("Cost basis change: -500");
          expect(message).toContain("Cost basis: 10500 -> 10000");
          expect(message).not.toMatch(/Quantity|Price|Cash/);
        },
      );

      it("passes the change and the statement's basis to the shared service, and commits the resolved change (#3344)", async () => {
        ctx.setUser({ userId: "u1", scopes: "write" });
        const preview = {
          ...createPreview,
          action: "ADJUST_COST_BASIS",
          quantity: null,
          price: null,
          basisAdjustment: -500,
        };
        investmentTransactionsService.prepareCreateInvestmentSingle.mockResolvedValue(
          preview,
        );
        investmentTransactionsService.prepareUpdateInvestmentSingle.mockResolvedValue(
          { ...preview, transactionId: "it1" },
        );
        investmentTransactionsService.create.mockResolvedValue({ id: "it1" });
        investmentTransactionsService.update.mockResolvedValue({ id: "it1" });

        await handlers["manage_investment_transactions"](
          {
            operation: "create",
            items: [
              {
                accountName: "Brokerage",
                action: "ADJUST_COST_BASIS",
                date: "2026-03-31",
                security: "XEQT",
                targetCostBasis: 10000,
              },
            ],
          },
          ctx,
        );
        expect(
          investmentTransactionsService.prepareCreateInvestmentSingle,
        ).toHaveBeenCalledWith(
          "u1",
          expect.objectContaining({ targetCostBasis: 10000 }),
        );
        expect(investmentTransactionsService.create).toHaveBeenCalledWith(
          "u1",
          expect.objectContaining({ basisAdjustment: -500 }),
        );
        expect(
          investmentTransactionsService.create.mock.calls[0][1],
        ).not.toHaveProperty("targetCostBasis");

        await handlers["manage_investment_transactions"](
          {
            operation: "update",
            items: [{ transactionId: "it1", basisAdjustment: -500 }],
          },
          ctx,
        );
        expect(
          investmentTransactionsService.prepareUpdateInvestmentSingle,
        ).toHaveBeenCalledWith(
          "u1",
          expect.objectContaining({ basisAdjustment: -500 }),
        );
        expect(investmentTransactionsService.update).toHaveBeenCalledWith(
          "u1",
          "it1",
          expect.objectContaining({ basisAdjustment: -500 }),
        );
      });

      it.each(["create", "update"] as const)(
        "keeps the share count of any other action on %s",
        async (operation) => {
          const message = await confirmationText(operation, createPreview);
          expect(message).toContain(`Quantity: ${createPreview.quantity}`);
          expect(message).not.toContain("Split ratio");
        },
      );
    });

    describe("a bond REDEEM (R2-1, R2-3, R2-6)", () => {
      const SERIES = "11111111-1111-5111-8111-111111111111";
      const split = {
        principal: 1000,
        interest: 470.5,
        deduction: 0,
        payout: 1470.5,
        outcome: "filled" as const,
      };
      const redeemPreview = {
        ...createPreview,
        action: "REDEEM",
        transactionDate: "2023-04-01",
        symbol: "EDO",
        securityName: "EDO bonds",
        securityCurrency: "PLN",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
        cashAmount: 1470.5,
        accruedInterest: 47.05,
        bondInstrumentId: SERIES,
        bondSeriesCode: "EDO0423",
        redemptionSplit: split,
      };
      const redeemArgs = {
        operation: "create",
        items: [
          {
            accountName: "Brokerage",
            action: "REDEEM",
            date: "2023-04-01",
            security: "EDO",
            quantity: 10,
          },
        ],
      };

      it("rejects an empty or blank series code, as the assistant's schema does, and trims a padded one", () => {
        const schema = configs["manage_investment_transactions"].inputSchema;
        const withCode = (bondSeriesCode: string) =>
          schema.safeParse({
            operation: "create",
            items: [{ ...redeemArgs.items[0], bondSeriesCode }],
          });
        expect(withCode("").success).toBe(false);
        expect(withCode("   ").success).toBe(false);
        expect(withCode("x".repeat(41)).success).toBe(false);
        const padded = withCode("  EDO0423 ");
        expect(padded.success).toBe(true);
        expect(padded.data.items[0].bondSeriesCode).toBe("EDO0423");
      });

      it("writes the accrued interest the card showed (single create)", async () => {
        ctx.setUser({ userId: "u1", scopes: "write" });
        investmentTransactionsService.prepareCreateInvestmentSingle.mockResolvedValue(
          redeemPreview,
        );
        investmentTransactionsService.create.mockResolvedValue({
          id: "inv-1",
          transactionDate: "2023-04-01",
        });
        await handlers["manage_investment_transactions"](redeemArgs, ctx);
        expect(investmentTransactionsService.create).toHaveBeenCalledWith(
          "u1",
          expect.objectContaining({
            action: "REDEEM",
            price: 100,
            accruedInterest: 47.05,
          }),
        );
      });

      it("writes the accrued interest of every row (bulk create)", async () => {
        server.server.getClientCapabilities.mockReturnValue({
          elicitation: { form: {} },
        });
        elicitInput.mockResolvedValue({ action: "accept" });
        ctx.setUser({ userId: "u1", scopes: "write" });
        investmentTransactionsService.prepareCreateInvestmentBulk.mockResolvedValue(
          {
            okPreviews: Array(6).fill(redeemPreview),
            okIndex: [0, 1, 2, 3, 4, 5],
            previewRows: Array(6).fill({ status: "ok" }),
            skipped: [],
          },
        );
        investmentTransactionsService.createBulk.mockResolvedValue({
          created: Array(6).fill({ id: "i1" }),
          skipped: [],
        });
        await handlers["manage_investment_transactions"](
          {
            operation: "create",
            items: Array(6).fill(redeemArgs.items[0]),
          },
          ctx,
        );
        expect(investmentTransactionsService.createBulk).toHaveBeenCalledWith(
          "u1",
          Array(6).fill(
            expect.objectContaining({ price: 100, accruedInterest: 47.05 }),
          ),
        );
      });

      it("writes the accrued interest of an edit (single and bulk update)", async () => {
        server.server.getClientCapabilities.mockReturnValue({
          elicitation: { form: {} },
        });
        elicitInput.mockResolvedValue({ action: "accept" });
        ctx.setUser({ userId: "u1", scopes: "write" });
        investmentTransactionsService.prepareUpdateInvestmentSingle.mockResolvedValue(
          { ...redeemPreview, transactionId: "it1" },
        );
        investmentTransactionsService.update.mockResolvedValue({ id: "it1" });
        await handlers["manage_investment_transactions"](
          {
            operation: "update",
            items: [{ transactionId: "it1", accruedInterest: 47.05 }],
          },
          ctx,
        );
        expect(investmentTransactionsService.update).toHaveBeenLastCalledWith(
          "u1",
          "it1",
          expect.objectContaining({ accruedInterest: 47.05 }),
        );

        investmentTransactionsService.prepareUpdateInvestmentBulk.mockResolvedValue(
          {
            okRows: ["it1", "it2", "it3", "it4", "it5", "it6"].map((id) => ({
              ...redeemPreview,
              transactionId: id,
            })),
            okIndex: [0, 1, 2, 3, 4, 5],
            previewRows: [],
            skipped: [],
          },
        );
        await handlers["manage_investment_transactions"](
          {
            operation: "update",
            items: ["it1", "it2", "it3", "it4", "it5", "it6"].map(
              (transactionId) => ({ transactionId, accruedInterest: 47.05 }),
            ),
          },
          ctx,
        );
        expect(investmentTransactionsService.update).toHaveBeenLastCalledWith(
          "u1",
          "it6",
          expect.objectContaining({ accruedInterest: 47.05 }),
        );
      });

      it("shows the series, the interest and the split in the confirmation text, and warns when the figures differ", async () => {
        ctx.setUser({ userId: "u1", scopes: "write" });
        server.server.getClientCapabilities.mockReturnValue({
          elicitation: { form: {} },
        });
        elicitInput.mockResolvedValue({ action: "decline" });
        investmentTransactionsService.prepareCreateInvestmentSingle.mockResolvedValue(
          {
            ...redeemPreview,
            redemptionSplit: { ...split, outcome: "differs" },
          },
        );
        await handlers["manage_investment_transactions"](redeemArgs, ctx);
        const message = elicitInput.mock.calls[0][0].message as string;
        expect(message).toContain("Series: EDO0423");
        expect(message).toContain("Accrued interest: 47.05");
        expect(message).toContain(
          "Redemption split: principal 1000, interest 470.5, deduction 0, payout 1470.5",
        );
        expect(message).toContain("Warning");
      });

      it("describes how the server fills a bond REDEEM in the schema", () => {
        const shape =
          configs["manage_investment_transactions"].inputSchema.shape.items
            .element.shape;
        expect(shape.accruedInterest.description).toMatch(/redemption split/);
      });
    });

    it("updates a single investment transaction", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      investmentTransactionsService.prepareUpdateInvestmentSingle.mockResolvedValue(
        { ...createPreview, transactionId: "it1", action: "SELL" },
      );
      investmentTransactionsService.update.mockResolvedValue({ id: "it1" });

      const result = await handlers["manage_investment_transactions"](
        {
          operation: "update",
          items: [{ transactionId: "it1", action: "SELL", quantity: 5 }],
        },
        ctx,
      );

      expect(
        investmentTransactionsService.prepareUpdateInvestmentSingle,
      ).toHaveBeenCalledWith(
        "u1",
        expect.objectContaining({
          transactionId: "it1",
          action: "SELL",
          quantity: 5,
        }),
      );
      expect(investmentTransactionsService.update).toHaveBeenCalled();
      const parsed = result.structuredContent as any;
      expect(parsed.id).toBe("it1");
    });

    it("shows one bulk update card and writes each edit on confirm", async () => {
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      elicitInput.mockResolvedValue({ action: "accept" });
      ctx.setUser({ userId: "u1", scopes: "write" });
      investmentTransactionsService.prepareUpdateInvestmentBulk.mockResolvedValue(
        {
          okRows: [
            {
              transactionId: "it1",
              accountId: "a1",
              action: "SELL",
              transactionDate: "2026-02-01",
              securityId: "s1",
              fundingAccountId: null,
              quantity: 5,
              price: 160,
              commission: 0,
              exchangeRate: 1,
              description: null,
            },
          ],
          okIndex: [0],
          previewRows: [{ status: "ok" }],
          skipped: [{ index: 1, reason: "not found" }],
        },
      );
      investmentTransactionsService.update.mockResolvedValue({ id: "it1" });

      const result = await handlers["manage_investment_transactions"](
        {
          operation: "update",
          items: [
            { transactionId: "it1", action: "SELL" },
            { transactionId: "bad", action: "SELL" },
            ...Array.from({ length: 4 }, (_, i) => ({
              transactionId: `it${i + 3}`,
              action: "SELL",
            })),
          ],
        },
        ctx,
      );

      expect(
        actionBuilderRef.buildBatchUpdateInvestmentTransactions,
      ).toHaveBeenCalled();
      expect(investmentTransactionsService.update).toHaveBeenCalledTimes(1);
      const parsed = result.structuredContent as any;
      expect(parsed.count).toBe(1);
      expect(parsed.skipped).toEqual([{ index: 1, reason: "not found" }]);
    });

    it("a confirmed bulk update skips the row that throws by its item index and commits the others", async () => {
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      elicitInput.mockResolvedValue({ action: "accept" });
      ctx.setUser({ userId: "u1", scopes: "write" });
      const row = (transactionId: string) => ({
        transactionId,
        accountId: "a1",
        action: "SELL",
        transactionDate: "2026-02-01",
        securityId: "s1",
        fundingAccountId: null,
        quantity: 5,
        price: 160,
        commission: 0,
        exchangeRate: 1,
        description: null,
      });
      investmentTransactionsService.prepareUpdateInvestmentBulk.mockResolvedValue(
        {
          okRows: [row("it1"), row("it3"), row("it4")],
          okIndex: [0, 2, 3],
          previewRows: [{ status: "ok" }, { status: "ok" }, { status: "ok" }],
          skipped: [],
        },
      );
      investmentTransactionsService.update
        .mockResolvedValueOnce({ id: "it1" })
        .mockRejectedValueOnce(
          new BadRequestException("Holding would go negative"),
        )
        .mockResolvedValueOnce({ id: "it4" });
      const record = jest.spyOn(McpWriteLimiter.prototype, "record");

      const result = await handlers["manage_investment_transactions"](
        {
          operation: "update",
          items: Array.from({ length: 6 }, (_, i) => ({
            transactionId: `it${i + 1}`,
            action: "SELL",
          })),
        },
        ctx,
      );

      expect(result.isError).toBeFalsy();
      const parsed = result.structuredContent as any;
      expect(parsed.ids).toEqual(["it1", "it4"]);
      expect(parsed.skipped).toEqual([
        { index: 2, reason: expect.stringContaining("negative") },
      ]);
      expect(record).toHaveBeenCalledTimes(2);
      record.mockRestore();
    });

    it("deletes a single investment transaction", async () => {
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      elicitInput.mockResolvedValue({ action: "accept" });
      ctx.setUser({ userId: "u1", scopes: "write" });
      investmentTransactionsService.previewDeleteInvestmentTransaction.mockResolvedValue(
        {
          transactionId: "it1",
          accountName: "Brokerage",
          action: "BUY",
          transactionDate: "2026-01-15",
          symbol: "AAPL",
          securityName: "Apple Inc.",
          securityCurrency: "USD",
          quantity: 10,
          price: 150,
          commission: 0,
          totalAmount: 1500,
          description: null,
        },
      );

      const result = await handlers["manage_investment_transactions"](
        { operation: "delete", items: [{ transactionId: "it1" }] },
        ctx,
      );

      expect(investmentTransactionsService.remove).toHaveBeenCalledWith(
        "u1",
        "it1",
      );
      const parsed = result.structuredContent as any;
      expect(parsed.id).toBe("it1");
      expect(parsed.deleted).toBe(true);
    });

    it("deletes the row list_investment_transactions named, by the id it listed (#2732)", async () => {
      ctx.setUser({ userId: "u1", scopes: "read,write" });
      accountsService.resolveAccountFilter.mockResolvedValue({
        accountIds: undefined,
      });
      investmentTransactionsService.getLlmInvestmentTransactions.mockResolvedValue(
        {
          transactionCount: 1,
          totalAmount: 1500,
          totalCommission: 0,
          incomeByCurrency: {},
          feesByCurrency: {},
          taxesByCurrency: {},
          totalQuantity: 10,
          actionCounts: { BUY: 1 },
          groupedBy: "security",
          groups: [],
          transactions: [
            {
              id: "it-listed",
              transactionDate: "2026-01-15",
              action: "BUY",
              accountName: "Brokerage",
              symbol: "AAPL",
              securityName: "Apple Inc.",
              quantity: 10,
              price: 150,
              commission: 0,
              totalAmount: 1500,
              incomeAmount: 0,
              incomeCurrency: "USD",
              currency: "USD",
              description: null,
              status: "CLEARED",
              charges: [],
              chargeCurrency: "USD",
              incomeCategoryName: null,
              grossAmount: null,
            },
          ],
          truncatedTransactionList: false,
        },
      );
      const listed = await handlers["list_investment_transactions"]({}, ctx);
      const id = (listed.structuredContent as any).transactions[0].id;
      expect(id).toBe("it-listed");

      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      elicitInput.mockResolvedValue({ action: "accept" });
      investmentTransactionsService.previewDeleteInvestmentTransaction.mockImplementation(
        async (_userId: string, transactionId: string) => ({
          transactionId,
          accountName: "Brokerage",
          action: "BUY",
          transactionDate: "2026-01-15",
          symbol: "AAPL",
          securityName: "Apple Inc.",
          securityCurrency: "USD",
          quantity: 10,
          price: 150,
          commission: 0,
          totalAmount: 1500,
          description: null,
        }),
      );

      const result = await handlers["manage_investment_transactions"](
        { operation: "delete", items: [{ transactionId: id }] },
        ctx,
      );

      expect(
        investmentTransactionsService.previewDeleteInvestmentTransaction,
      ).toHaveBeenCalledWith("u1", "it-listed");
      expect(investmentTransactionsService.remove).toHaveBeenCalledWith(
        "u1",
        "it-listed",
      );
      expect((result.structuredContent as any).id).toBe("it-listed");
    });

    it("shows one bulk delete card and removes each on confirm", async () => {
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      elicitInput.mockResolvedValue({ action: "accept" });
      ctx.setUser({ userId: "u1", scopes: "write" });
      investmentTransactionsService.prepareDeleteInvestmentBulk.mockResolvedValue(
        {
          okRows: [{ transactionId: "it1" }, { transactionId: "it2" }],
          okIndex: [0, 1],
          previewRows: [{ status: "ok" }, { status: "ok" }],
          skipped: [],
        },
      );

      const result = await handlers["manage_investment_transactions"](
        {
          operation: "delete",
          items: Array.from({ length: 6 }, (_, i) => ({
            transactionId: `it${i + 1}`,
          })),
        },
        ctx,
      );

      expect(
        actionBuilderRef.buildBatchDeleteInvestmentTransactions,
      ).toHaveBeenCalled();
      expect(investmentTransactionsService.remove).toHaveBeenCalledTimes(2);
      const parsed = result.structuredContent as any;
      expect(parsed.count).toBe(2);
    });

    it("errors when no bulk delete row could be prepared", async () => {
      ctx.setUser({ userId: "u1", scopes: "write" });
      investmentTransactionsService.prepareDeleteInvestmentBulk.mockResolvedValue(
        { okRows: [], okIndex: [], previewRows: [], skipped: [] },
      );
      const result = await handlers["manage_investment_transactions"](
        {
          operation: "delete",
          items: [{ transactionId: "it1" }, { transactionId: "it2" }],
        },
        ctx,
      );
      expect(result.isError).toBe(true);
      expect(investmentTransactionsService.remove).not.toHaveBeenCalled();
    });
  });
});
