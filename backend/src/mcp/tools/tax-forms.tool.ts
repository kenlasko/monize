import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/server";
import type { ServerContext } from "@modelcontextprotocol/server";
import { manageTaxFormsSchema } from "../../ai/query/tax-form-tool-schema";
import {
  taxFormRowWrites,
  taxFormWrites,
} from "../../ai/actions/tax-form-commit";
import { taxFormCommitRow } from "../../tax-forms/tax-form-tool.types";
import {
  MAX_TAX_FORM_CREATE_LINES,
  TAX_FORM_CODE_MAX,
  TAX_FORM_DESCRIPTION_MAX,
  TAX_FORM_LINE_REF_MAX,
  TAX_FORM_NAME_MAX,
} from "../../tax-forms/tax-form-limits";
import { TAX_FORM_SEARCH_MAX } from "../../tax-forms/dto/tax-form-query.dto";
import { TaxFormToolPrepService } from "../../tax-forms/tax-form-tool-prep.service";
import type {
  ManageTaxFormOperation,
  ManageTaxFormRow,
} from "../../tax-forms/tax-form-tool.types";
import { AiRelayService } from "../../ai/relay/ai-relay.service";
import { AiActionBuilderService } from "../../ai/actions/ai-action-builder.service";
import { AiActionsService } from "../../ai/actions/ai-actions.service";
import {
  ApprovalMode,
  PendingAiAction,
  resolveApprovalMode,
} from "../../ai/actions/ai-action.types";
import {
  bulkSkipReason,
  describeSkippedRows,
} from "../../common/bulk-create.types";
import { RELAY_PREVIEW_SHOWN, emitRelayCard } from "../mcp-relay-confirm";
import {
  resolveUserContext,
  requireScope,
  toolResult,
  toolError,
  safeToolError,
} from "../mcp-context";
import {
  cardKey,
  confirmItemsForCards,
  confirmWrite,
  confirmWriteMany,
  isAsk,
} from "../mcp-confirm";
import { McpWriteLimiter } from "../mcp-write-limiter";
import { manageTaxFormsOutput } from "../tool-output-schemas";
import { WRITE } from "../mcp-annotations";
import {
  manageOperation,
  approvalMode,
  dryRun,
  itemsArray,
} from "./schema-fragments";

/** What one tax form card proposes, as the text of an MCP confirmation. */
function confirmLineFor(card: PendingAiAction): string {
  const p = card.preview;
  const line = (n: string | null | undefined) =>
    n ? `${n} ${p.name}` : `${p.name}`;
  const look =
    (p.taxFormDescription !== undefined
      ? `\nDescription: ${p.taxFormDescription ?? "(cleared)"}`
      : "") +
    (p.taxFormJurisdiction !== undefined
      ? `\nJurisdiction: ${p.taxFormJurisdiction ?? "(cleared)"}`
      : "");
  const kinds = p.taxFormRetirementKindCount ?? 0;
  const used =
    `${p.taxFormCategoryCount ?? 0} categor${p.taxFormCategoryCount === 1 ? "y uses" : "ies use"} it` +
    (kinds > 0
      ? `\n${kinds} retirement plan contribution kind${kinds === 1 ? " uses" : "s use"} it`
      : "");
  switch (card.type) {
    case "create_tax_form":
      return `Create this tax form?\nName: ${p.name}${look}${p.taxFormLines?.length ? `\nLines: ${p.taxFormLines.join("; ")}` : ""}`;
    case "update_tax_form":
      return `Apply this tax form edit?\nForm: ${p.previousName ?? p.name}${p.previousName ? `\nRename to: ${p.name}` : ""}${look}`;
    case "delete_tax_form":
      return `Delete this tax form and its ${p.taxFormLineCount ?? 0} line(s)?\nName: ${p.name}\n${used}; they lose the form and keep everything else.`;
    case "create_tax_form_line":
      return `Add this line to ${p.taxFormName}?\nLine: ${line(p.taxLineNumber)}`;
    case "update_tax_form_line":
      return `Apply this line edit on ${p.taxFormName}?\nLine: ${p.previousName ?? p.name}${p.previousName ? `\nRename to: ${p.name}` : ""}${p.taxLineNumber !== undefined ? `\nNumber: ${p.taxLineNumber ?? "(cleared)"}` : ""}`;
    default:
      return `Delete this line of ${p.taxFormName}?\nLine: ${line(p.taxLineNumber)}\n${used}; they keep the form.`;
  }
}

/**
 * `manage_tax_forms`: a thin adapter over `TaxFormToolPrepService`, the
 * methods the assistant's executor calls too. `list` reads (scope `read`); a
 * write proposes cards, and an approved card commits through
 * `AiActionsService.commitApproved`, the executors `/ai/actions/confirm` uses,
 * so a tax form write is validated once whichever surface approved it; the
 * MCP write cap is this tool's.
 */
@Injectable()
export class McpTaxFormsTools {
  constructor(
    private readonly prepService: TaxFormToolPrepService,
    private readonly relayService: AiRelayService,
    private readonly actionBuilder: AiActionBuilderService,
    private readonly aiActions: AiActionsService,
    private readonly writeLimiter: McpWriteLimiter,
  ) {}

  register(server: McpServer) {
    server.registerTool(
      "manage_tax_forms",
      {
        title: "Manage tax forms",
        annotations: WRITE,
        description:
          "List, create, edit or delete tax forms and their lines. list (no " +
          "items) returns each form, its lines and use counts. An item " +
          "acts on a line of `form` when `line` is given, else on the form; " +
          "one call acts on forms or lines. `form` is the name (a create's " +
          "new name); `line` is a line's name, number or 'number name' (a " +
          "create's new name). Empty strings clear. Deleting a form deletes " +
          "its lines; categories and plan kinds lose only the deleted form " +
          "or line.",
        inputSchema: z.object({
          operation: manageOperation("list"),
          search: z
            .string()
            .max(TAX_FORM_SEARCH_MAX)
            .optional()
            .describe("list: text."),
          items: itemsArray(
            z.object({
              form: z.string().max(TAX_FORM_NAME_MAX),
              newName: z
                .string()
                .max(TAX_FORM_NAME_MAX)
                .optional()
                .describe("update."),
              description: z.string().max(TAX_FORM_DESCRIPTION_MAX).optional(),
              jurisdiction: z.string().max(TAX_FORM_CODE_MAX).optional(),
              line: z.string().max(TAX_FORM_LINE_REF_MAX).optional(),
              lineNumber: z.string().max(TAX_FORM_CODE_MAX).optional(),
              lines: z
                .array(
                  z.object({
                    name: z.string().max(TAX_FORM_NAME_MAX),
                    lineNumber: z.string().max(TAX_FORM_CODE_MAX).optional(),
                  }),
                )
                .max(MAX_TAX_FORM_CREATE_LINES)
                .optional()
                .describe("Form create: its lines."),
            }),
          ).optional(),
          approvalMode: approvalMode(),
          dryRun: dryRun(),
        }),
        outputSchema: manageTaxFormsOutput,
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
          // The assistant's rules, so both surfaces refuse alike (an update
          // with no change, items mixing forms and lines, a field the
          // operation does not take).
          const shared = manageTaxFormsSchema.safeParse({
            operation: args.operation,
            search: args.search,
            items: args.items,
          });
          if (!shared.success) {
            return toolError(
              shared.error.issues
                .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
                .join("; "),
            );
          }
          if (args.operation === "list") {
            return toolResult(
              await this.prepService.list(user.userId, args.search),
            );
          }
          const operation = args.operation as ManageTaxFormOperation;
          const items = (args.items ?? []) as ManageTaxFormRow[];
          if (args.dryRun) {
            const prep = await this.prepService.prepareMany(
              user.userId,
              operation,
              items,
            );
            return toolResult({
              dryRun: true,
              operation,
              previews: prep.previewRows,
              skipped: prep.skipped,
              message:
                "This is a preview. Call again with dryRun=false to apply the changes.",
            });
          }
          if (items.length === 1) {
            return await this.writeOne(
              server,
              ctx,
              user.userId,
              operation,
              items[0],
            );
          }
          return await this.writeMany(
            server,
            ctx,
            user.userId,
            operation,
            items,
            resolveApprovalMode(
              args.approvalMode as ApprovalMode | undefined,
              items.length,
            ),
          );
        } catch (err: unknown) {
          return safeToolError(err);
        }
      },
    );
  }

  private async writeOne(
    server: McpServer,
    ctx: ServerContext,
    userId: string,
    operation: ManageTaxFormOperation,
    item: ManageTaxFormRow,
  ) {
    const preview = await this.prepService.prepareOne(userId, operation, item);
    // A form created with its lines writes each line too.
    const writes = taxFormRowWrites(preview.type, taxFormCommitRow(preview));
    const budget = await this.writeLimiter.reserve(userId, writes);
    if (budget) return budget;
    const action = this.actionBuilder.buildTaxFormAction(userId, preview);
    // Only the round that ASKS may hand the confirmation to the web chat. On a
    // retry the human has already answered in their own client.
    if (
      !ctx.mcpReq.requestState() &&
      (await emitRelayCard(this.relayService, userId, action))
    ) {
      return toolResult(RELAY_PREVIEW_SHOWN);
    }
    const confirmation = await confirmWrite(
      server,
      ctx,
      confirmLineFor(action),
      action.descriptor,
    );
    if (isAsk(confirmation)) return confirmation.ask;
    if (confirmation === "declined") {
      return toolError(
        "Cancelled: the confirmation was declined, so nothing was changed.",
      );
    }
    // "accepted", or "unsupported": no dialog reached a human, which
    // confirmWrite allows only for a single create or edit.
    const result = await this.aiActions.commitApproved(
      userId,
      action.descriptor,
    );
    await this.writeLimiter.record(userId, action.type, writes);
    return toolResult({
      id: result.id,
      count: 1,
      ...(operation === "delete" ? { deleted: true } : {}),
    });
  }

  private async writeMany(
    server: McpServer,
    ctx: ServerContext,
    userId: string,
    operation: ManageTaxFormOperation,
    items: ManageTaxFormRow[],
    mode: ApprovalMode,
  ) {
    const prep = await this.prepService.prepareMany(userId, operation, items);
    if (prep.okPreviews.length === 0) {
      return toolError(
        `None of the tax form changes could be prepared.${describeSkippedRows(prep.skipped, items.length)}`,
      );
    }
    // One call acts on forms or on lines (the shared schema), so every row
    // has the first one's action type.
    const batchOperation = prep.okPreviews[0].type;
    const budget = await this.writeLimiter.reserve(
      userId,
      taxFormWrites(batchOperation, prep.okRows),
    );
    if (budget) return budget;

    if (mode === "individual") {
      const cards = prep.okPreviews.map((p) =>
        this.actionBuilder.buildTaxFormAction(userId, p),
      );
      if (
        !ctx.mcpReq.requestState() &&
        (await emitRelayCard(this.relayService, userId, cards[0]))
      ) {
        for (const card of cards.slice(1)) {
          await emitRelayCard(this.relayService, userId, card);
        }
        return toolResult(RELAY_PREVIEW_SHOWN);
      }
      // Every card is asked in ONE round, as manage_tags does.
      const answers = await confirmWriteMany(
        server,
        ctx,
        confirmItemsForCards(cards, confirmLineFor),
      );
      if (!(answers instanceof Map)) return answers.ask;
      const ids: string[] = [];
      const skippedAtCommit: { index: number; reason: string }[] = [];
      for (const [index, card] of cards.entries()) {
        if (answers.get(cardKey(index)) === "declined") continue;
        // Each card commits on its own: one refused at confirm (a form or
        // line changed since it was built) is reported by its item index and
        // never hides the cards already written.
        try {
          const result = await this.aiActions.commitApproved(
            userId,
            card.descriptor,
          );
          await this.writeLimiter.record(
            userId,
            card.type,
            taxFormRowWrites(batchOperation, prep.okRows[index]),
          );
          ids.push(result.id);
        } catch (err: unknown) {
          skippedAtCommit.push({
            index: prep.okIndex[index] ?? index,
            reason: bulkSkipReason(err),
          });
        }
      }
      return toolResult({
        ids,
        count: ids.length,
        skipped: [...prep.skipped, ...skippedAtCommit],
      });
    }

    const action = this.actionBuilder.buildBatchActions(
      userId,
      batchOperation,
      prep.okRows,
      prep.previewRows,
    );
    if (
      !ctx.mcpReq.requestState() &&
      (await emitRelayCard(this.relayService, userId, action))
    ) {
      return toolResult(RELAY_PREVIEW_SHOWN);
    }
    const confirmation = await confirmWrite(
      server,
      ctx,
      `Apply ${prep.okPreviews.length} tax form change(s) (${operation})?${prep.skipped.length ? ` (${prep.skipped.length} skipped)` : ""}`,
      action.descriptor,
    );
    if (isAsk(confirmation)) return confirmation.ask;
    if (confirmation === "declined") {
      return toolError(
        "Cancelled: the confirmation was declined, so nothing was changed.",
      );
    }
    const result = await this.aiActions.commitApproved(
      userId,
      action.descriptor,
    );
    const ids = result.ids ?? [];
    const skippedRows = new Set((result.skipped ?? []).map((s) => s.index));
    await this.writeLimiter.record(
      userId,
      batchOperation,
      taxFormWrites(
        batchOperation,
        prep.okRows.filter((_row, index) => !skippedRows.has(index)),
      ),
    );
    // A row the commit skipped is reported by its index in the call's items.
    const skippedAtCommit = (result.skipped ?? []).map((skip) => ({
      index: prep.okIndex[skip.index] ?? skip.index,
      reason: skip.reason,
    }));
    return toolResult({
      ids,
      count: ids.length,
      skipped: [...prep.skipped, ...skippedAtCommit],
    });
  }
}
