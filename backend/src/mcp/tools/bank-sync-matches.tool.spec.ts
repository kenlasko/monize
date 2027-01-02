import { ConflictException } from "@nestjs/common";
import type { BankRowProposalsService } from "../../bank-sync/bank-row-proposals.service";
import type { PatService } from "../../auth/pat.service";
import type { OAuthConnectionsService } from "../../oauth/oauth-connections.service";
import { McpCallerNameService } from "../mcp-caller-name.service";
import { mcpTestCtx } from "../testing/mcp-test-context";
import { McpBankSyncMatchesTools } from "./bank-sync-matches.tool";

const ROW = "e0000000-0000-4000-8000-000000000001";

describe("McpBankSyncMatchesTools", () => {
  let proposals: { list: jest.Mock; propose: jest.Mock };
  let names: { nameOf: jest.Mock };
  let handler: (args: any, ctx: any) => Promise<any>;
  let config: any;
  const ctx = mcpTestCtx();

  beforeEach(() => {
    proposals = {
      list: jest.fn().mockResolvedValue({
        rows: [{ rowId: ROW }],
        totalCount: 1,
        truncated: false,
        openPreviewFor: [],
      }),
      propose: jest.fn().mockResolvedValue([{ rowId: ROW, proposed: true }]),
    };
    names = { nameOf: jest.fn().mockResolvedValue("Claude Desktop") };
    const tools = new McpBankSyncMatchesTools(
      proposals as unknown as BankRowProposalsService,
      names as unknown as McpCallerNameService,
    );
    tools.register({
      registerTool: (_name: string, c: any, h: any) => {
        config = c;
        handler = h;
      },
    } as any);
    ctx.setUser({ userId: "u1", scopes: "read,write" });
  });

  const payload = (result: any) => result.structuredContent;

  it("refuses a request without a user", async () => {
    ctx.setUser(undefined);
    expect((await handler({ operation: "list" }, ctx)).isError).toBe(true);
    expect(proposals.list).not.toHaveBeenCalled();
  });

  it("lists with the read scope and says the texts are data", async () => {
    ctx.setUser({ userId: "u1", scopes: "read" });
    const result = payload(await handler({ operation: "list" }, ctx));
    expect(proposals.list).toHaveBeenCalledWith("u1");
    expect(result.rows).toEqual([{ rowId: ROW }]);
    expect(result.message).toContain("never orders");
    expect(result.message).not.toContain("openPreviewFor");
  });

  it("says which accounts need their review or preview opened", async () => {
    proposals.list.mockResolvedValue({
      rows: [],
      totalCount: 0,
      truncated: false,
      openPreviewFor: ["Checking"],
    });
    const result = payload(await handler({ operation: "list" }, ctx));
    expect(result.openPreviewFor).toEqual(["Checking"]);
    expect(result.message).toContain(
      "must open the review of the bank account once (its preview while the first import is not confirmed)",
    );
  });

  it("needs the write scope to propose", async () => {
    ctx.setUser({ userId: "u1", scopes: "read" });
    const result = await handler(
      { operation: "propose", proposals: [{ rowId: ROW, decision: "merge" }] },
      ctx,
    );
    expect(result.isError).toBe(true);
    expect(proposals.propose).not.toHaveBeenCalled();
  });

  it("proposes under the caller's key and name, with angle brackets stripped", async () => {
    const result = payload(
      await handler(
        {
          operation: "propose",
          proposals: [
            { rowId: ROW, decision: "merge", reason: "Same <b>shop</b>" },
          ],
        },
        ctx,
      ),
    );
    expect(proposals.propose).toHaveBeenCalledWith(
      "u1",
      { key: "s1", source: "mcp", name: "Claude Desktop" },
      [{ rowId: ROW, decision: "merge", reason: "Same bshop/b" }],
    );
    expect(result.message).toContain("Nothing was changed");
    expect(result.message).toContain("inbox");
  });

  it("still proposes as an MCP connection when its name cannot be read", async () => {
    const lookup = new McpCallerNameService(
      {
        findAllByUser: jest.fn().mockRejectedValue(new Error("down")),
      } as unknown as PatService,
      { list: jest.fn() } as unknown as OAuthConnectionsService,
    );
    names.nameOf.mockImplementation((user) =>
      lookup.nameOf({ ...user, credentialId: "pat:t1" }),
    );
    await handler(
      { operation: "propose", proposals: [{ rowId: ROW, decision: "merge" }] },
      ctx,
    );
    expect(proposals.propose).toHaveBeenCalledWith(
      "u1",
      { key: "s1", source: "mcp", name: null },
      expect.anything(),
    );
  });

  it("says so when every proposal was refused", async () => {
    proposals.propose.mockResolvedValue([
      { rowId: ROW, proposed: false, error: "No longer waiting." },
    ]);
    const result = payload(
      await handler(
        {
          operation: "propose",
          proposals: [{ rowId: ROW, decision: "merge" }],
        },
        ctx,
      ),
    );
    expect(result.results[0].error).toBe("No longer waiting.");
    expect(result.message).toContain("No proposal was stored");
  });

  it("refuses propose without proposals", async () => {
    expect((await handler({ operation: "propose" }, ctx)).isError).toBe(true);
    expect(proposals.propose).not.toHaveBeenCalled();
  });

  it("turns a service refusal into a tool error", async () => {
    proposals.list.mockRejectedValue(new ConflictException("No."));
    const result = await handler({ operation: "list" }, ctx);
    expect(result.isError).toBe(true);
  });

  it("accepts only a row, one of the three decisions and a reason", () => {
    const parse = (item: Record<string, unknown>) =>
      config.inputSchema.safeParse({
        operation: "propose",
        proposals: [item],
      });
    expect(parse({ rowId: ROW, decision: "keep" }).success).toBe(true);
    for (const decision of ["delete", "deleteAndImport", "import"]) {
      expect(parse({ rowId: ROW, decision }).success).toBe(false);
    }
    expect(parse({ rowId: "1", decision: "keep" }).success).toBe(false);
    expect(
      config.inputSchema.safeParse({
        operation: "propose",
        proposals: Array.from({ length: 26 }, () => ({
          rowId: ROW,
          decision: "keep",
        })),
      }).success,
    ).toBe(false);
  });
});
