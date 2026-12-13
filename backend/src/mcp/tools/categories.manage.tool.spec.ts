import { ConflictException, NotFoundException } from "@nestjs/common";
import { McpCategoriesTools } from "./categories.tool";
import { McpWriteLimiter } from "../mcp-write-limiter";
import { AuthAttemptCounterService } from "../../auth/auth-attempt-counter.service";
import { createAuthAttemptCounterMock } from "../../test-helpers/auth-attempt-counter-testing";
import { mcpTestCtx, McpTestContext } from "../testing/mcp-test-context";

const CAT = "c0000000-0000-4000-8000-000000000001";

/**
 * A builder double that mints a FRESH envelope per call, as the real
 * `AiActionBuilderService` does (see transactions.tool.spec.ts for why a frozen
 * double hides a fingerprint defect).
 */
function buildActionBuilderMock(): Record<string, jest.Mock> {
  let minted = 0;
  const envelope = () => ({
    userId: "u1",
    actionId: `action-${++minted}`,
    expiresAt: 1_700_000_000_000 + minted,
  });
  return {
    buildCategoryAction: jest.fn((_userId: string, preview: any) => ({
      type: preview.type,
      preview: {
        name: preview.name ?? preview.currentName,
        ...(preview.type === "delete_category" && preview.reassignTo
          ? {
              categoryReassignTo: preview.reassignToName ?? null,
              categoryUsageCount: preview.usageCount,
            }
          : {}),
      },
      descriptor: { ...envelope(), ...preview },
    })),
    buildBatchActions: jest.fn((_userId: string, operation: string, rows) => ({
      type: "batch_actions",
      preview: { rows: [] },
      descriptor: { ...envelope(), type: "batch_actions", operation, rows },
    })),
  };
}

describe("McpCategoriesTools manage_categories", () => {
  let tool: McpCategoriesTools;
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
  const handlers: Record<string, (...args: any[]) => any> = {};
  const configs: Record<string, any> = {};

  const createPreview = {
    type: "create_category",
    name: "Internet",
    parentId: null,
    parentName: null,
    categoryType: "expense",
  };

  beforeEach(() => {
    prep = {
      prepareOne: jest.fn().mockResolvedValue(createPreview),
      prepareMany: jest.fn(async (_u: string, _op: string, rows: any[]) => ({
        okPreviews: rows.map((r) => ({
          type: "update_category",
          categoryId: CAT,
          currentName: r.category,
          color: r.color,
        })),
        okRows: rows.map((r) => ({ categoryId: CAT, color: r.color })),
        previewRows: rows.map((r) => ({ status: "ok", name: r.category })),
        okIndex: rows.map((_r, i) => i),
        skipped: [],
      })),
    };
    relayService = { emitPendingAction: jest.fn().mockResolvedValue(false) };
    actionBuilder = buildActionBuilderMock();
    aiActions = {
      commitApproved: jest
        .fn()
        .mockResolvedValue({ type: "create_category", id: CAT }),
    };
    limiter = new McpWriteLimiter(
      createAuthAttemptCounterMock() as unknown as AuthAttemptCounterService,
    );
    jest.spyOn(limiter, "record");
    tool = new McpCategoriesTools(
      {} as never,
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
      // No elicitation capability: the "unsupported" path, where the client's
      // own tool-call prompt is the consent step.
      server: { getClientCapabilities: jest.fn().mockReturnValue({}) },
    };
    ctx = mcpTestCtx(undefined, {
      elicitInput: jest.fn().mockResolvedValue({ action: "accept" }),
    });
    tool.register(server as any);
  });

  const call = (args: Record<string, unknown>, scopes = "read,write") => {
    ctx.setUser({ userId: "u1", scopes });
    return handlers["manage_categories"](args, ctx);
  };

  it("registers manage_categories as a delete-capable write", () => {
    const c = configs["manage_categories"];
    expect(c.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
    expect(c.outputSchema).toBeDefined();
  });

  it("refuses without the write scope, before preparing anything", async () => {
    const result = await call(
      { operation: "create", items: [{ category: "Internet" }] },
      "read",
    );
    expect(result.isError).toBe(true);
    expect(prep.prepareOne).not.toHaveBeenCalled();
  });

  it("commits one confirmed card through the confirm endpoint's executors", async () => {
    const result = await call({
      operation: "create",
      items: [{ category: "Internet", budgetMark: "NEED" }],
    });
    expect(prep.prepareOne).toHaveBeenCalledWith("u1", "create", {
      category: "Internet",
      budgetMark: "NEED",
    });
    expect(aiActions.commitApproved).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({ type: "create_category", name: "Internet" }),
    );
    expect(limiter.record).toHaveBeenCalledWith("u1", "create_category", 1);
    expect(result.structuredContent).toEqual({ id: CAT, count: 1 });
  });

  it("asks a human before a deletion, naming where the records go", async () => {
    server.server.getClientCapabilities.mockReturnValue({
      elicitation: { form: {} },
    });
    prep.prepareOne.mockResolvedValue({
      type: "delete_category",
      categoryId: CAT,
      name: "Medical",
      usageCount: 4,
      reassignTo: "uncategorized",
      reassignToName: null,
    });
    aiActions.commitApproved.mockResolvedValue({
      type: "delete_category",
      id: CAT,
    });
    const result = await call({
      operation: "delete",
      items: [{ category: "Medical", reassignTo: "Uncategorized" }],
    });
    const [request] = (ctx.mcpReq.elicitInput as jest.Mock).mock.calls[0];
    expect(JSON.stringify(request)).toContain(
      "4 record(s) move to Uncategorized",
    );
    expect(result.structuredContent).toEqual({
      id: CAT,
      count: 1,
      deleted: true,
    });
  });

  it("writes nothing when the confirmation is declined", async () => {
    server.server.getClientCapabilities.mockReturnValue({
      elicitation: { form: {} },
    });
    (ctx.mcpReq.elicitInput as jest.Mock).mockResolvedValue({
      action: "decline",
    });
    const result = await call({
      operation: "create",
      items: [{ category: "Internet" }],
    });
    expect(result.isError).toBe(true);
    expect(aiActions.commitApproved).not.toHaveBeenCalled();
  });

  it("shows a relay card instead of writing on a web-chat turn", async () => {
    relayService.emitPendingAction.mockResolvedValue(true);
    const result = await call({
      operation: "create",
      items: [{ category: "Internet" }],
    });
    expect(relayService.emitPendingAction).toHaveBeenCalled();
    expect(aiActions.commitApproved).not.toHaveBeenCalled();
    expect(result.isError).toBeFalsy();
  });

  it("previews without writing on a dry run", async () => {
    const result = await call({
      operation: "update",
      items: [{ category: "Medical", color: "#000000" }],
      dryRun: true,
    });
    expect(prep.prepareMany).toHaveBeenCalledWith("u1", "update", [
      { category: "Medical", color: "#000000" },
    ]);
    expect(result.structuredContent.dryRun).toBe(true);
    expect(aiActions.commitApproved).not.toHaveBeenCalled();
  });

  it("surfaces a refusal from the shared prep and writes nothing", async () => {
    prep.prepareOne.mockRejectedValue(
      new NotFoundException(
        "You have no category named \"Medicl\". Did you mean 'Medical'?",
      ),
    );
    const result = await call({
      operation: "update",
      items: [{ category: "Medicl", color: "#000000" }],
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Did you mean 'Medical'?");
    expect(aiActions.commitApproved).not.toHaveBeenCalled();
  });

  it("refuses what the assistant's schema refuses: an update with no change", async () => {
    const result = await call({
      operation: "update",
      items: [{ category: "Medical" }],
    });
    expect(result.isError).toBe(true);
    expect(prep.prepareOne).not.toHaveBeenCalled();
  });

  it("commits six edits as one batch card, counting the rows written", async () => {
    server.server.getClientCapabilities.mockReturnValue({
      elicitation: { form: {} },
    });
    aiActions.commitApproved.mockResolvedValue({
      type: "batch_actions",
      id: "c1",
      ids: ["c1", "c2", "c3", "c4", "c5"],
      count: 5,
      skipped: [{ index: 2, reason: "Could not apply this row." }],
    });
    const items = ["A", "B", "C", "D", "E", "F"].map((category) => ({
      category,
      color: "#000000",
    }));
    const result = await call({ operation: "update", items });
    expect(actionBuilder.buildBatchActions).toHaveBeenCalledWith(
      "u1",
      "update_category",
      expect.any(Array),
      expect.any(Array),
    );
    expect(limiter.record).toHaveBeenCalledWith("u1", "update_category", 5);
    expect(result.structuredContent.count).toBe(5);
    expect(result.structuredContent.skipped).toEqual([
      { index: 2, reason: "Could not apply this row." },
    ]);
  });

  it("reports a card refused at commit by its item index, keeping the cards written", async () => {
    server.server.getClientCapabilities.mockReturnValue({
      elicitation: { form: {} },
    });
    aiActions.commitApproved
      .mockResolvedValueOnce({ type: "update_category", id: "c1" })
      .mockRejectedValueOnce(new ConflictException("Tax lines changed"))
      .mockResolvedValueOnce({ type: "update_category", id: "c3" });
    const result = await call({
      operation: "update",
      items: ["A", "B", "C"].map((category) => ({
        category,
        color: "#000000",
      })),
    });
    expect(aiActions.commitApproved).toHaveBeenCalledTimes(3);
    expect(limiter.record).toHaveBeenCalledTimes(2);
    expect(result.structuredContent.ids).toEqual(["c1", "c3"]);
    expect(result.structuredContent.skipped).toEqual([
      { index: 1, reason: "Tax lines changed" },
    ]);
  });

  it("refuses a batch where nothing could be prepared", async () => {
    prep.prepareMany.mockResolvedValue({
      okPreviews: [],
      okRows: [],
      previewRows: [],
      okIndex: [],
      skipped: [
        { index: 0, reason: "unknown" },
        { index: 1, reason: "unknown" },
      ],
    });
    const result = await call({
      operation: "delete",
      items: [{ category: "A" }, { category: "B" }],
    });
    expect(result.isError).toBe(true);
    expect(aiActions.commitApproved).not.toHaveBeenCalled();
  });
});
