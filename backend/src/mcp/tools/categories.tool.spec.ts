import { McpCategoriesTools } from "./categories.tool";
import { mcpTestCtx, McpTestContext } from "../testing/mcp-test-context";

describe("McpCategoriesTools", () => {
  let tool: McpCategoriesTools;
  let categoriesService: Record<string, jest.Mock>;
  let server: { registerTool: jest.Mock };
  let ctx: McpTestContext;
  const handlers: Record<string, (...args: any[]) => any> = {};

  beforeEach(() => {
    categoriesService = {
      getLlmCategories: jest.fn(),
    };

    tool = new McpCategoriesTools(
      categoriesService as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    server = {
      registerTool: jest.fn((name, _opts, handler) => {
        handlers[name] = handler;
      }),
    };

    ctx = mcpTestCtx();
    tool.register(server as any);
  });

  it("registers list_categories and manage_categories", () => {
    expect(server.registerTool.mock.calls.map(([name]) => name)).toEqual([
      "list_categories",
      "manage_categories",
    ]);
  });

  describe("list_categories", () => {
    it("passes the group, inherited flag, mark and tax names through", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      const row = {
        id: "c1",
        name: "Rent",
        qualifiedName: "Home: Rent",
        group: "Essentials",
        groupInherited: true,
        budgetMark: "NEED",
        abbreviation: null,
        tax: {
          include: true,
          treatment: "DEDUCTIBLE",
          percentage: 50,
          form: "T2125",
          line: "8860 Rent",
          copy: null,
        },
      };
      categoriesService.getLlmCategories.mockResolvedValue({
        categories: [row],
        totalCount: 1,
      });
      const result = await handlers["list_categories"]({}, ctx);
      expect(result.structuredContent.categories[0]).toMatchObject(row);
    });

    it("returns error when no user context", async () => {
      ctx.setUser(undefined);
      const result = await handlers["list_categories"]({}, ctx);
      expect(result.isError).toBe(true);
    });

    it("delegates to categoriesService.getLlmCategories with no filters", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      categoriesService.getLlmCategories.mockResolvedValue({
        categories: [
          {
            id: "c1",
            name: "Food",
            parentName: null,
            type: "expense",
            transactionCount: 0,
          },
        ],
        totalCount: 1,
      });

      const result = await handlers["list_categories"]({}, ctx);
      expect(categoriesService.getLlmCategories).toHaveBeenCalledWith("u1", {
        type: undefined,
        search: undefined,
      });
      const parsed = result.structuredContent as any;
      expect(parsed.totalCount).toBe(1);
      expect(parsed.categories[0].name).toBe("Food");
    });

    it("passes type and search filters through", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      categoriesService.getLlmCategories.mockResolvedValue({
        categories: [],
        totalCount: 0,
      });

      await handlers["list_categories"](
        { type: "income", search: "salary" },
        ctx,
      );

      expect(categoriesService.getLlmCategories).toHaveBeenCalledWith("u1", {
        type: "income",
        search: "salary",
      });
    });

    it("handles service errors", async () => {
      ctx.setUser({ userId: "u1", scopes: "read" });
      categoriesService.getLlmCategories.mockRejectedValue(
        new Error("DB fail"),
      );

      const result = await handlers["list_categories"]({}, ctx);
      expect(result.isError).toBe(true);
    });

    it("returns error when scope is insufficient", async () => {
      ctx.setUser({ userId: "u1", scopes: "write_only" } as any);
      const result = await handlers["list_categories"]({}, ctx);
      expect(result.isError).toBe(true);
    });
  });
});
