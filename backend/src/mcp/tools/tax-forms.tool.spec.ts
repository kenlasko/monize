import { NotFoundException } from "@nestjs/common";
import { McpTaxFormsTools } from "./tax-forms.tool";
import { McpWriteLimiter } from "../mcp-write-limiter";
import { AuthAttemptCounterService } from "../../auth/auth-attempt-counter.service";
import { createAuthAttemptCounterMock } from "../../test-helpers/auth-attempt-counter-testing";
import { mcpTestCtx, McpTestContext } from "../testing/mcp-test-context";
import {
  TaxFormPreview,
  taxFormCommitRow,
  taxFormPreviewRow,
} from "../../tax-forms/tax-form-tool.types";

const FORM = "f0000000-0000-4000-8000-000000000001";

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
    buildTaxFormAction: jest.fn((_userId: string, preview: any) => ({
      type: preview.type,
      preview: { name: preview.name ?? preview.currentName },
      descriptor: { ...envelope(), ...preview },
    })),
    buildBatchActions: jest.fn((_userId: string, operation: string, rows) => ({
      type: "batch_actions",
      preview: { rows: [] },
      descriptor: { ...envelope(), type: "batch_actions", operation, rows },
    })),
  };
}

describe("McpTaxFormsTools", () => {
  let tool: McpTaxFormsTools;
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
    type: "create_tax_form",
    name: "T1",
    description: null,
    jurisdiction: null,
    lines: [],
  };

  beforeEach(() => {
    prep = {
      list: jest.fn().mockResolvedValue({
        forms: [
          {
            name: "T1",
            description: null,
            jurisdiction: "CA",
            categoryCount: 1,
            lines: [],
          },
        ],
        total: 1,
        truncated: false,
      }),
      prepareOne: jest.fn().mockResolvedValue(createPreview),
      prepareMany: jest.fn(async (_u: string, _op: string, rows: any[]) => ({
        okPreviews: rows.map((r) => ({
          type: "create_tax_form_line",
          taxFormId: FORM,
          formName: r.form,
          name: r.line,
          lineNumber: null,
        })),
        okRows: rows.map((r) => ({
          taxFormId: FORM,
          name: r.line,
          lineNumber: null,
        })),
        previewRows: rows.map((r) => ({ status: "ok", name: r.line })),
        okIndex: rows.map((_r, i) => i),
        skipped: [],
      })),
    };
    relayService = { emitPendingAction: jest.fn().mockResolvedValue(false) };
    actionBuilder = buildActionBuilderMock();
    aiActions = {
      commitApproved: jest
        .fn()
        .mockResolvedValue({ type: "create_tax_form", id: FORM }),
    };
    limiter = new McpWriteLimiter(
      createAuthAttemptCounterMock() as unknown as AuthAttemptCounterService,
    );
    jest.spyOn(limiter, "record");
    tool = new McpTaxFormsTools(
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
    return handlers["manage_tax_forms"](args, ctx);
  };

  it("registers manage_tax_forms as a delete-capable write with every field", () => {
    expect(Object.keys(configs)).toEqual(["manage_tax_forms"]);
    const c = configs["manage_tax_forms"];
    expect(c.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
    expect(c.title).toEqual(expect.any(String));
    expect(c.description).toEqual(expect.any(String));
    expect(c.inputSchema).toBeDefined();
    expect(c.outputSchema).toBeDefined();
  });

  describe("list", () => {
    it("reads with the read scope alone", async () => {
      const result = await call({ operation: "list", search: "T" }, "read");
      expect(prep.list).toHaveBeenCalledWith("u1", "T");
      expect(result.structuredContent.forms[0].name).toBe("T1");
      expect(result.structuredContent.total).toBe(1);
    });

    it("refuses without the read scope", async () => {
      const result = await call({ operation: "list" }, "write");
      expect(result.isError).toBe(true);
      expect(prep.list).not.toHaveBeenCalled();
    });

    it("refuses items on a list", async () => {
      const result = await call({ operation: "list", items: [{ form: "T1" }] });
      expect(result.isError).toBe(true);
      expect(prep.list).not.toHaveBeenCalled();
    });
  });

  describe("writes", () => {
    it("refuses without the write scope, before preparing anything", async () => {
      const result = await call(
        { operation: "create", items: [{ form: "T1" }] },
        "read",
      );
      expect(result.isError).toBe(true);
      expect(prep.prepareOne).not.toHaveBeenCalled();
    });

    it("refuses a write without items", async () => {
      const result = await call({ operation: "create" });
      expect(result.isError).toBe(true);
      expect(prep.prepareOne).not.toHaveBeenCalled();
    });

    it("commits one confirmed card through the confirm endpoint's executors", async () => {
      const result = await call({
        operation: "create",
        items: [{ form: "T1" }],
      });
      expect(prep.prepareOne).toHaveBeenCalledWith("u1", "create", {
        form: "T1",
      });
      expect(aiActions.commitApproved).toHaveBeenCalledWith(
        "u1",
        expect.objectContaining({ type: "create_tax_form", name: "T1" }),
      );
      expect(limiter.record).toHaveBeenCalledWith("u1", "create_tax_form", 1);
      expect(result.structuredContent).toEqual({ id: FORM, count: 1 });
    });

    it("reserves and counts a form created with its lines as one write per row", async () => {
      prep.prepareOne.mockResolvedValue({
        ...createPreview,
        lines: [
          { name: "Medical", lineNumber: "1" },
          { name: "Gifts", lineNumber: null },
        ],
      });
      const reserve = jest.spyOn(limiter, "reserve");
      await call({ operation: "create", items: [{ form: "T1" }] });
      expect(reserve).toHaveBeenCalledWith("u1", 3);
      expect(limiter.record).toHaveBeenCalledWith("u1", "create_tax_form", 3);
    });

    it("refuses a form with its lines that would pass the daily cap, writing nothing", async () => {
      prep.prepareOne.mockResolvedValue({
        ...createPreview,
        lines: Array.from({ length: 40 }, (_, i) => ({
          name: `L${i}`,
          lineNumber: null,
        })),
      });
      jest
        .spyOn(limiter, "checkLimit")
        .mockResolvedValue({ currentCount: 10, limit: 50 } as never);
      const result = await call({
        operation: "create",
        items: [{ form: "T1" }],
      });
      expect(result.isError).toBe(true);
      expect(aiActions.commitApproved).not.toHaveBeenCalled();
    });

    it("asks a human before a deletion and reports it deleted", async () => {
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      prep.prepareOne.mockResolvedValue({
        type: "delete_tax_form",
        taxFormId: FORM,
        name: "T1",
        lineCount: 2,
        categoryCount: 1,
        retirementKindCount: 0,
      });
      aiActions.commitApproved.mockResolvedValue({
        type: "delete_tax_form",
        id: FORM,
      });
      const result = await call({
        operation: "delete",
        items: [{ form: "T1" }],
      });
      expect(ctx.mcpReq.elicitInput).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.not.stringContaining("retirement plan"),
        }),
        expect.anything(),
      );
      expect(result.structuredContent).toEqual({
        id: FORM,
        count: 1,
        deleted: true,
      });
    });

    it("names the retirement plan kinds a deletion clears in the confirmation", async () => {
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      prep.prepareOne.mockResolvedValue({
        type: "delete_tax_form",
        taxFormId: FORM,
        name: "T1",
        lineCount: 1,
        categoryCount: 0,
        retirementKindCount: 2,
      });
      // The real card: its preview row and its signed commit row.
      actionBuilder.buildTaxFormAction.mockImplementationOnce(
        (_userId: string, preview: TaxFormPreview) => ({
          type: preview.type,
          preview: taxFormPreviewRow(preview),
          descriptor: {
            userId: "u1",
            actionId: "action-kinds",
            ...taxFormCommitRow(preview),
            type: preview.type,
          },
        }),
      );
      aiActions.commitApproved.mockResolvedValue({
        type: "delete_tax_form",
        id: FORM,
      });
      await call({ operation: "delete", items: [{ form: "T1" }] });
      expect(ctx.mcpReq.elicitInput).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining(
            "0 categories use it\n2 retirement plan contribution kinds use it; they lose the form",
          ),
        }),
        expect.anything(),
      );
      expect(aiActions.commitApproved).toHaveBeenCalledWith(
        "u1",
        expect.objectContaining({
          expectedCategoryCount: 0,
          expectedRetirementKindCount: 2,
        }),
      );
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
        items: [{ form: "T1" }],
      });
      expect(result.isError).toBe(true);
      expect(aiActions.commitApproved).not.toHaveBeenCalled();
    });

    it("shows a relay card instead of writing on a web-chat turn", async () => {
      relayService.emitPendingAction.mockResolvedValue(true);
      const result = await call({
        operation: "create",
        items: [{ form: "T1" }],
      });
      expect(relayService.emitPendingAction).toHaveBeenCalled();
      expect(aiActions.commitApproved).not.toHaveBeenCalled();
      expect(result.isError).toBeFalsy();
    });

    it("previews without writing on a dry run", async () => {
      const result = await call({
        operation: "create",
        items: [{ form: "T1", line: "Medical" }],
        dryRun: true,
      });
      expect(prep.prepareMany).toHaveBeenCalledWith("u1", "create", [
        { form: "T1", line: "Medical" },
      ]);
      expect(result.structuredContent.dryRun).toBe(true);
      expect(aiActions.commitApproved).not.toHaveBeenCalled();
    });

    it("surfaces a refusal from the shared prep and writes nothing", async () => {
      prep.prepareOne.mockRejectedValue(
        new NotFoundException("Unknown tax form: T2. Did you mean: T1?"),
      );
      const result = await call({
        operation: "update",
        items: [{ form: "T2", newName: "T3" }],
      });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("Did you mean: T1?");
      expect(aiActions.commitApproved).not.toHaveBeenCalled();
    });

    it("refuses what the assistant's schema refuses: forms and lines in one call", async () => {
      const result = await call({
        operation: "delete",
        items: [{ form: "T1" }, { form: "T1", line: "10400" }],
      });
      expect(result.isError).toBe(true);
      expect(prep.prepareMany).not.toHaveBeenCalled();
    });

    it("refuses an update that names no change", async () => {
      const result = await call({
        operation: "update",
        items: [{ form: "T1" }],
      });
      expect(result.isError).toBe(true);
      expect(prep.prepareOne).not.toHaveBeenCalled();
    });

    it("commits six line creates as one card of the line operation, counting each write", async () => {
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      aiActions.commitApproved.mockResolvedValue({
        type: "batch_actions",
        id: "l1",
        ids: ["l1", "l2", "l3", "l4", "l5"],
        count: 5,
        skipped: [{ index: 2, reason: "Could not apply this row." }],
      });
      const items = ["A", "B", "C", "D", "E", "F"].map((line) => ({
        form: "T1",
        line,
      }));
      const result = await call({ operation: "create", items });
      expect(actionBuilder.buildBatchActions).toHaveBeenCalledWith(
        "u1",
        "create_tax_form_line",
        expect.any(Array),
        expect.any(Array),
      );
      expect(aiActions.commitApproved).toHaveBeenCalledTimes(1);
      expect(limiter.record).toHaveBeenCalledTimes(1);
      expect(limiter.record).toHaveBeenCalledWith(
        "u1",
        "create_tax_form_line",
        5,
      );
      expect(result.structuredContent.count).toBe(5);
      expect(result.structuredContent.skipped).toEqual([
        { index: 2, reason: "Could not apply this row." },
      ]);
    });

    it("commits each approved card of a small batch on its own", async () => {
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      aiActions.commitApproved
        .mockResolvedValueOnce({ type: "create_tax_form_line", id: "l1" })
        .mockResolvedValueOnce({ type: "create_tax_form_line", id: "l2" });
      const result = await call({
        operation: "create",
        items: [
          { form: "T1", line: "A" },
          { form: "T1", line: "B" },
        ],
      });
      expect(actionBuilder.buildTaxFormAction).toHaveBeenCalledTimes(2);
      expect(aiActions.commitApproved).toHaveBeenCalledTimes(2);
      expect(result.structuredContent.ids).toEqual(["l1", "l2"]);
    });

    it("reports a card refused at commit by its item index, keeping the cards written", async () => {
      server.server.getClientCapabilities.mockReturnValue({
        elicitation: { form: {} },
      });
      aiActions.commitApproved
        .mockResolvedValueOnce({ type: "create_tax_form_line", id: "l1" })
        .mockRejectedValueOnce(
          new NotFoundException("Tax form line l2 not found"),
        )
        .mockResolvedValueOnce({ type: "create_tax_form_line", id: "l3" });
      const result = await call({
        operation: "create",
        items: ["A", "B", "C"].map((line) => ({ form: "T1", line })),
      });
      expect(aiActions.commitApproved).toHaveBeenCalledTimes(3);
      expect(limiter.record).toHaveBeenCalledTimes(2);
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent.ids).toEqual(["l1", "l3"]);
      expect(result.structuredContent.skipped).toEqual([
        { index: 1, reason: "Tax form line l2 not found" },
      ]);
    });

    it("refuses a batch where nothing could be prepared", async () => {
      prep.prepareMany.mockResolvedValue({
        okPreviews: [],
        okRows: [],
        previewRows: [],
        okIndex: [],
        skipped: [
          { index: 0, reason: "taken" },
          { index: 1, reason: "taken" },
        ],
      });
      const result = await call({
        operation: "create",
        items: [{ form: "A" }, { form: "B" }],
      });
      expect(result.isError).toBe(true);
      expect(aiActions.commitApproved).not.toHaveBeenCalled();
    });
  });
});
