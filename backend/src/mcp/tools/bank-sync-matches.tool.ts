import { Injectable } from "@nestjs/common";
import { McpServer } from "@modelcontextprotocol/server";
import {
  bankRowProposalItem,
  bankRowProposalList,
  bankSyncMatchesFields,
} from "../../ai/query/bank-sync-match-tool-schema";
import { BankRowProposalsService } from "../../bank-sync/bank-row-proposals.service";
import {
  bankRowsListMessage,
  bankRowsProposedMessage,
} from "../../bank-sync/bank-row-tool.guide";
import { stripHtml } from "../../common/sanitization.util";
import { CREATE } from "../mcp-annotations";
import { McpCallerNameService } from "../mcp-caller-name.service";
import {
  callerKey,
  requireScope,
  resolveUserContext,
  safeToolError,
  toolError,
  toolResult,
} from "../mcp-context";
import { bankSyncMatchesOutput } from "../tool-output-schemas";
import { uuidString } from "./schema-fragments";

/**
 * The bank rows that wait for a decision, for an MCP agent: read them and
 * propose what to do (docs/specs/bank-sync-assistant-matches.md section 3). A
 * thin adapter over `BankRowProposalsService`, which the in-app assistant's
 * tool uses too. A proposal is not a write to the ledger: a person approves it
 * in the AI review inbox, so nothing is confirmed here and none of the daily
 * write cap is spent, as for `ai_review_requests`.
 */
@Injectable()
export class McpBankSyncMatchesTools {
  constructor(
    private readonly proposals: BankRowProposalsService,
    private readonly callerNames: McpCallerNameService,
  ) {}

  register(server: McpServer) {
    server.registerTool(
      "bank_sync_matches",
      {
        title: "Bank sync matches",
        annotations: CREATE,
        description:
          "Bank transactions that may duplicate ones the user entered and wait for a decision. " +
          "list shows each beside that entry; it never contacts the bank. " +
          "propose suggests a decision per row; the user approves it in the AI review inbox first.",
        inputSchema: bankSyncMatchesFields.extend({
          proposals: bankRowProposalList(
            bankRowProposalItem.extend({ rowId: uuidString() }),
          ),
        }),
        outputSchema: bankSyncMatchesOutput,
      },
      async (args, ctx) => {
        const user = resolveUserContext(ctx);
        if (!user) return toolError("No user context");
        const check = requireScope(
          user.scopes,
          args.operation === "list" ? "read" : "write",
        );
        if (check.error) return check.result;

        try {
          if (args.operation === "list") {
            const list = await this.proposals.list(user.userId);
            return toolResult({
              ...list,
              message: bankRowsListMessage(list.openPreviewFor),
            });
          }
          if (!args.proposals) return toolError("proposals is required.");
          const key = callerKey(ctx);
          if (!key) {
            return toolError(
              "This connection cannot be identified, so it cannot propose.",
            );
          }
          const results = await this.proposals.propose(
            user.userId,
            { key, source: "mcp", name: await this.callerNames.nameOf(user) },
            args.proposals.map((item) => ({
              ...item,
              reason: stripHtml(item.reason),
            })),
          );
          return toolResult({
            results,
            message: bankRowsProposedMessage(results),
          });
        } catch (err: unknown) {
          return safeToolError(err);
        }
      },
    );
  }
}
