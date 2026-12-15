import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/server";
import type { ServerContext } from "@modelcontextprotocol/server";
import {
  CATEGORY_REF_MAX,
  TAX_FORM_COPY_MAX,
  manageCategoryTaxLinesSchema,
} from "../../ai/query/category-tax-line-tool-schema";
import {
  MAX_CATEGORY_TAX_LINE_PAYEES,
  MAX_CATEGORY_TAX_LINE_TAGS,
  TAX_LINE_PAYEE_MODES,
} from "../../categories/category-tax-line.types";
import { TAX_TREATMENTS } from "../../categories/category-tax.types";
import { taxPercentageArg } from "../../ai/query/category-tool-schema";
import {
  TAX_FORM_LINE_REF_MAX,
  TAX_FORM_NAME_MAX,
} from "../../tax-forms/tax-form-limits";
import {
  CategoryTaxLineToolPrepService,
  ManageCategoryTaxLineOperation,
} from "../../tax-forms/category-tax-line-tool-prep.service";
import { AiRelayService } from "../../ai/relay/ai-relay.service";
import { AiActionBuilderService } from "../../ai/actions/ai-action-builder.service";
import { AiActionsService } from "../../ai/actions/ai-actions.service";
import { PendingAiAction } from "../../ai/actions/ai-action.types";
import { RELAY_PREVIEW_SHOWN, emitRelayCard } from "../mcp-relay-confirm";
import {
  resolveUserContext,
  requireScope,
  toolResult,
  toolError,
  safeToolError,
} from "../mcp-context";
import { confirmWrite, isAsk } from "../mcp-confirm";
import { McpWriteLimiter } from "../mcp-write-limiter";
import { manageCategoryTaxLinesOutput } from "../tool-output-schemas";
import { WRITE } from "../mcp-annotations";
import { dryRun } from "./schema-fragments";

/** What one category tax line card proposes, as the text of an MCP confirmation. */
function confirmLineFor(card: PendingAiAction): string {
  const p = card.preview;
  const where = p.taxLineLabel
    ? `${p.taxFormName} ${p.taxLineLabel}`
    : `${p.taxFormName}`;
  const copy = p.taxFormCopy ? ` (copy ${p.taxFormCopy})` : "";
  const tags = (names: string[] | undefined) =>
    names && names.length > 0 ? names.join(", ") : "none (every transaction)";
  const payees = (mode: string | undefined, names: string[] | undefined) =>
    mode === "only"
      ? `only ${(names ?? []).join(", ")}`
      : mode === "except"
        ? `all except ${(names ?? []).join(", ")}`
        : "every payee";
  switch (p.categoryTaxLineOp) {
    case "add":
      return `Put ${p.name} on this tax form line?\nLine: ${where}${copy}\nRequired tags: ${tags(p.requiredTagNames)}\nPayees: ${payees(p.payeeMode, p.payeeNames)}`;
    case "remove":
      return `Take ${p.name} off this tax form line?\nLine: ${where}${copy}`;
    default:
      return (
        `Apply this edit to ${p.name} on ${where}?` +
        (p.previousTaxFormCopy !== undefined
          ? `\nCopy: ${p.previousTaxFormCopy ?? "(none)"} -> ${p.taxFormCopy ?? "(none)"}`
          : "") +
        (p.previousRequiredTagNames !== undefined
          ? `\nRequired tags: ${tags(p.previousRequiredTagNames)} -> ${tags(p.requiredTagNames)}`
          : "") +
        (p.previousPayeeMode !== undefined
          ? `\nPayees: ${payees(p.previousPayeeMode, p.previousPayeeNames)} -> ${payees(p.payeeMode, p.payeeNames)}`
          : "")
      );
  }
}

/**
 * `manage_category_tax_lines` (issue #3021): a thin adapter over
 * `CategoryTaxLineToolPrepService`, the methods the assistant's executor
 * calls too. `list` reads (scope `read`); a write proposes one card, and an
 * approved card commits through `AiActionsService.commitApproved`, the
 * executor `/ai/actions/confirm` uses, so the change is validated once
 * whichever surface approved it.
 */
@Injectable()
export class McpCategoryTaxLinesTools {
  constructor(
    private readonly prepService: CategoryTaxLineToolPrepService,
    private readonly relayService: AiRelayService,
    private readonly actionBuilder: AiActionBuilderService,
    private readonly aiActions: AiActionsService,
    private readonly writeLimiter: McpWriteLimiter,
  ) {}

  register(server: McpServer) {
    server.registerTool(
      "manage_category_tax_lines",
      {
        title: "Manage category tax lines",
        annotations: WRITE,
        description:
          "Read or change a category's tax form lines. A line counts rows " +
          "tagged with one of requiredTags (if any) and, by payeeMode, paid " +
          "to one of payees (only) or none (except); taxTreatment ('' " +
          "follows the category) and taxPercentage set how it reports. " +
          "Writes act on the link named by form, line, copy.",
        inputSchema: z.object({
          operation: z.enum(["list", "add", "update", "remove"]),
          category: z
            .string()
            .max(CATEGORY_REF_MAX)
            .describe("Name or 'Parent: Child'."),
          form: z.string().max(TAX_FORM_NAME_MAX).optional(),
          line: z
            .string()
            .max(TAX_FORM_LINE_REF_MAX)
            .optional()
            .describe("Name or number; omit for the form alone."),
          copy: z.string().max(TAX_FORM_COPY_MAX).optional(),
          newCopy: z.string().max(TAX_FORM_COPY_MAX).optional(),
          requiredTags: z
            .array(z.string().max(100))
            .max(MAX_CATEGORY_TAX_LINE_TAGS)
            .optional(),
          payeeMode: z.enum(TAX_LINE_PAYEE_MODES).optional(),
          payees: z
            .array(z.string().max(255))
            .max(MAX_CATEGORY_TAX_LINE_PAYEES)
            .optional(),
          taxTreatment: z.enum([...TAX_TREATMENTS, ""]).optional(),
          taxPercentage: taxPercentageArg(),
          dryRun: dryRun(),
        }),
        outputSchema: manageCategoryTaxLinesOutput,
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
          // The assistant's rules, so both surfaces refuse alike.
          const shared = manageCategoryTaxLinesSchema.safeParse({
            operation: args.operation,
            category: args.category,
            form: args.form,
            line: args.line,
            copy: args.copy,
            newCopy: args.newCopy,
            requiredTags: args.requiredTags,
            payeeMode: args.payeeMode,
            payees: args.payees,
            taxTreatment: args.taxTreatment,
            taxPercentage: args.taxPercentage,
          });
          if (!shared.success) {
            return toolError(
              shared.error.issues
                .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
                .join("; "),
            );
          }
          const input = shared.data;
          if (input.operation === "list") {
            return toolResult(
              await this.prepService.list(user.userId, input.category),
            );
          }
          const operation = input.operation as ManageCategoryTaxLineOperation;
          const preview = await this.prepService.prepare(
            user.userId,
            operation,
            { ...input, form: input.form ?? "" },
          );
          const action = this.actionBuilder.buildCategoryTaxLinesAction(
            user.userId,
            preview,
          );
          if (args.dryRun) {
            return toolResult({
              dryRun: true,
              operation,
              preview: action.preview,
              message:
                "This is a preview. Call again with dryRun=false to apply the change.",
            });
          }
          return await this.write(server, ctx, user.userId, action);
        } catch (err: unknown) {
          return safeToolError(err);
        }
      },
    );
  }

  private async write(
    server: McpServer,
    ctx: ServerContext,
    userId: string,
    action: PendingAiAction,
  ) {
    const budget = await this.writeLimiter.reserve(userId, 1);
    if (budget) return budget;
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
    const result = await this.aiActions.commitApproved(
      userId,
      action.descriptor,
    );
    await this.writeLimiter.record(userId, action.type, 1);
    return toolResult({
      id: result.id,
      category: action.preview.name,
      count: 1,
    });
  }
}
