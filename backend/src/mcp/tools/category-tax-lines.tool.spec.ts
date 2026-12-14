import { NotFoundException } from "@nestjs/common";
import { McpCategoryTaxLinesTools } from "./category-tax-lines.tool";
import { McpWriteLimiter } from "../mcp-write-limiter";
import { AuthAttemptCounterService } from "../../auth/auth-attempt-counter.service";
import { createAuthAttemptCounterMock } from "../../test-helpers/auth-attempt-counter-testing";
import { mcpTestCtx, McpTestContext } from "../testing/mcp-test-context";

const CATEGORY = "c0000000-0000-4000-8000-000000000001";

/** `manage_category_tax_lines` on the MCP server (issue #3021). */
describe("McpCategoryTaxLinesTools", () => {
  let tool: McpCategoryTaxLinesTools;
  let prep: Record<string, jest.Mock>;
  let relayService: { emitPendingAction: jest.Mock };
  let actionBuilder: Record<string, jest.Mock>;
  let aiActions: { commitApproved: jest.Mock };
  let limiter: McpWriteLimiter;
  let server: {
    registerTool: jest.Mock;
    server: { getClientCapabilities: jest.Mock };
  };
  let ctx: McpTestContext;
  let elicitInput: jest.Mock;
  const handlers: Record<string, (...args: any[]) => any> = {};
  const configs: Record<string, any> = {};

  const preview = {
    categoryId: CATEGORY,
    categoryName: "Health: Dental",
    op: "update",
    expectedTaxLines: [],
    taxLines: [],
    display: {
      taxFormName: "T1 General",
      taxLineLabel: "33099 Medical expenses",
      taxFormCopy: null,
      requiredTagNames: ["Family"],
      previousRequiredTagNames: [],
    },
  };

  beforeEach(() => {
    prep = {
      list: jest.fn().mockResolvedValue({
        category: "Health: Dental",
        taxInclude: true,
        treatment: "CREDIT",
        lines: [],
      }),
      prepare: jest.fn().mockResolvedValue(preview),
    };
    relayService = { emitPendingAction: jest.fn().mockResolvedValue(false) };
    actionBuilder = {
      buildCategoryTaxLinesAction: jest.fn((_u: string, p: any) => ({
        type: "update_category_tax_lines",
        preview: {
          name: p.categoryName,
          categoryTaxLineOp: p.op,
          ...p.display,
        },
        descriptor: {
          type: "update_category_tax_lines",
          userId: "u1",
          actionId: "action-1",
          expiresAt: 1_700_000_000_000,
          categoryId: p.categoryId,
        },
      })),
    };
    aiActions = {
      commitApproved: jest
        .fn()
        .mockResolvedValue({ type: "update_category_tax_lines", id: CATEGORY }),
    };
    limiter = new McpWriteLimiter(
      createAuthAttemptCounterMock() as unknown as AuthAttemptCounterService,
    );
    jest.spyOn(limiter, "record");
    tool = new McpCategoryTaxLinesTools(
      prep as never,
      relayService as never,
      actionBuilder as never,
      aiActions as never,
      limiter,
    );
    server = {
      registerTool: jest.fn((name, opts, handler) => {
        handlers[name] = handler;
        configs[name] = opts;
      }),
      server: {
        getClientCapabilities: jest
          .fn()
          .mockReturnValue({ elicitation: { form: {} } }),
      },
    };
    elicitInput = jest.fn().mockResolvedValue({
      action: "accept",
      content: { confirm: true },
    });
    ctx = mcpTestCtx(undefined, { elicitInput });
    tool.register(server as any);
  });

  const call = (args: Record<string, unknown>, scopes = "read,write") => {
    ctx.setUser({ userId: "u1", scopes });
    return handlers["manage_category_tax_lines"](args, ctx);
  };

  it("registers a write tool with every field", () => {
    const c = configs["manage_category_tax_lines"];
    expect(c.annotations).toMatchObject({ readOnlyHint: false });
    expect(c.title).toEqual(expect.any(String));
    expect(c.inputSchema).toBeDefined();
    expect(c.outputSchema).toBeDefined();
  });

  it("lists with the read scope alone", async () => {
    const result = await call(
      { operation: "list", category: "Health: Dental" },
      "read",
    );
    expect(prep.list).toHaveBeenCalledWith("u1", "Health: Dental");
    expect(result.structuredContent.category).toBe("Health: Dental");
  });

  it("refuses a write without the write scope, before preparing it", async () => {
    const result = await call(
      { operation: "add", category: "Dental", form: "T1 General" },
      "read",
    );
    expect(result.isError).toBe(true);
    expect(prep.prepare).not.toHaveBeenCalled();
  });

  it("refuses what the shared schema refuses, as the assistant does", async () => {
    const result = await call({
      operation: "update",
      category: "Dental",
      form: "T1 General",
    });
    expect(result.isError).toBe(true);
    expect(prep.prepare).not.toHaveBeenCalled();
  });

  it("asks, then commits the card through the confirm endpoint's executor", async () => {
    const result = await call({
      operation: "update",
      category: "Health: Dental",
      form: "T1 General",
      line: "33099",
      requiredTags: ["Family"],
    });
    expect(prep.prepare).toHaveBeenCalledWith(
      "u1",
      "update",
      expect.objectContaining({
        category: "Health: Dental",
        form: "T1 General",
        line: "33099",
        requiredTags: ["Family"],
      }),
    );
    expect(String(elicitInput.mock.calls[0][0].message)).toContain(
      "Required tags: none (every transaction) -> Family",
    );
    expect(aiActions.commitApproved).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({ type: "update_category_tax_lines" }),
    );
    expect(limiter.record).toHaveBeenCalledWith(
      "u1",
      "update_category_tax_lines",
      1,
    );
    expect(result.structuredContent).toEqual({
      id: CATEGORY,
      category: "Health: Dental",
      count: 1,
    });
  });

  it("passes a payee rule to the door and shows its change in the confirmation (#3044)", async () => {
    prep.prepare.mockResolvedValue({
      ...preview,
      display: {
        ...preview.display,
        previousRequiredTagNames: undefined,
        payeeMode: "except",
        payeeNames: ["Gym"],
        previousPayeeMode: "any",
        previousPayeeNames: [],
      },
    });
    await call({
      operation: "update",
      category: "Health: Dental",
      form: "T1 General",
      payeeMode: "except",
      payees: ["Gym"],
    });
    expect(prep.prepare).toHaveBeenCalledWith(
      "u1",
      "update",
      expect.objectContaining({ payeeMode: "except", payees: ["Gym"] }),
    );
    expect(String(elicitInput.mock.calls[0][0].message)).toContain(
      "Payees: every payee -> all except Gym",
    );
  });

  it("refuses payees on an add without a payee mode", async () => {
    const result = await call({
      operation: "add",
      category: "Health: Dental",
      form: "T1 General",
      payees: ["Gym"],
    });
    expect(result.isError).toBe(true);
    expect(prep.prepare).not.toHaveBeenCalled();
  });

  it("writes nothing when the confirmation is declined", async () => {
    elicitInput.mockResolvedValue({ action: "decline" });
    const result = await call({
      operation: "remove",
      category: "Health: Dental",
      form: "T1 General",
    });
    expect(result.isError).toBe(true);
    expect(aiActions.commitApproved).not.toHaveBeenCalled();
  });

  it("previews without writing on a dry run", async () => {
    const result = await call({
      operation: "add",
      category: "Health: Dental",
      form: "T1 General",
      dryRun: true,
    });
    expect(result.structuredContent.dryRun).toBe(true);
    expect(aiActions.commitApproved).not.toHaveBeenCalled();
  });

  it("reports a refusal from the door as a tool error", async () => {
    prep.prepare.mockRejectedValue(new NotFoundException("Unknown tag: X."));
    const result = await call({
      operation: "add",
      category: "Health: Dental",
      form: "T1 General",
      requiredTags: ["X"],
    });
    expect(result.isError).toBe(true);
    expect(aiActions.commitApproved).not.toHaveBeenCalled();
  });
});
