import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/server";
import type { ServerContext } from "@modelcontextprotocol/server";
import { CategoriesService } from "../../categories/categories.service";
import { CategoryToolPrepService } from "../../categories/category-tool-prep.service";
import {
  manageCategoriesSchema,
  taxPercentageArg,
} from "../../ai/query/category-tool-schema";
import { booleanArg } from "../../common/tool-schemas";
import { CATEGORY_TYPES } from "../../categories/category-type.util";
import {
  BUDGET_MARKS,
  TAX_TREATMENTS,
} from "../../categories/category-tax.types";
import { MAX_CATEGORY_TAX_LINES } from "../../categories/category-tax-line.types";
import {
  CATEGORY_ABBREVIATION_MAX,
  CATEGORY_DESCRIPTION_MAX,
  CATEGORY_GROUP_NAME_MAX,
  CATEGORY_ICON_MAX,
  CATEGORY_NAME_MAX,
  CATEGORY_REF_MAX,
  CATEGORY_TAX_COPY_MAX,
} from "../../categories/category-tool.types";
import type {
  ManageCategoryOperation,
  ManageCategoryRow,
} from "../../categories/category-tool.types";
import {
  TAX_FORM_LINE_REF_MAX,
  TAX_FORM_NAME_MAX,
} from "../../tax-forms/tax-form-limits";
import { AiRelayService } from "../../ai/relay/ai-relay.service";
import { AiActionBuilderService } from "../../ai/actions/ai-action-builder.service";
import { AiActionsService } from "../../ai/actions/ai-actions.service";
import {
  ApprovalMode,
  CategoryTaxLinePreview,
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
import {
  getCategoriesOutput,
  manageCategoriesOutput,
} from "../tool-output-schemas";
import { READ_ONLY, WRITE } from "../mcp-annotations";
import {
  approvalMode,
  dryRun,
  itemsArray,
  manageOperation,
} from "./schema-fragments";

/** A tax form line a category is reported on, as a confirmation names it. */
function taxLineText(line: CategoryTaxLinePreview): string {
  const where = line.line ? `${line.form} ${line.line}` : line.form;
  return line.copy ? `${where} (copy ${line.copy})` : where;
}

/** What one category card proposes, as the text of an MCP confirmation. */
function confirmLineFor(card: PendingAiAction): string {
  const p = card.preview;
  const shown = (value: string | number | boolean | null | undefined) =>
    value === null ? "(cleared)" : String(value);
  const fields: Array<[string, unknown]> = [
    ["Parent", p.categoryParent === null ? "(top level)" : p.categoryParent],
    ["Type", p.categoryType],
    ["Description", p.categoryDescription],
    ["Colour", p.categoryColor],
    ["Icon", p.categoryIcon],
    ["Auto-sign", p.categoryAutoSign],
    ["Group", p.categoryGroup],
    ["Mark as", p.categoryBudgetMark],
    ["Abbreviation", p.categoryAbbreviation],
    ["Include on tax reports", p.categoryTaxInclude],
    ["Tax treatment", p.categoryTaxTreatment],
    ["Tax percentage", p.categoryTaxPercentage],
  ];
  const lines = fields
    .filter(([, value]) => value !== undefined)
    .map(
      ([label, value]) =>
        `\n${label}: ${shown(value as string | number | boolean | null)}`,
    );
  if (p.categoryTaxLines) {
    lines.push(
      `\nTax form lines: ${p.categoryTaxLines.map(taxLineText).join("; ") || "(none)"}`,
    );
  }
  if (p.categoryTaxToDescendants) {
    lines.push("\nCopy the tax settings to its subcategories");
  }
  switch (card.type) {
    case "create_category":
      return `Create this category?\nName: ${p.name}${lines.join("")}`;
    case "update_category":
      return `Apply this category edit?\nCategory: ${p.previousName ?? p.name}${p.previousName ? `\nRename to: ${p.name}` : ""}${lines.join("")}`;
    default:
      return p.categoryReassignTo !== undefined
        ? `Delete this category?\nName: ${p.name}\n${p.categoryUsageCount ?? 0} record(s) move to ${p.categoryReassignTo ?? "Uncategorized"}.`
        : `Delete this category?\nName: ${p.name}\nNothing uses it.`;
  }
}

/** One tax form line named by the model. */
const taxLineInput = z.object({
  form: z.string().max(TAX_FORM_NAME_MAX),
  line: z.string().max(TAX_FORM_LINE_REF_MAX).optional(),
  copy: z.string().max(CATEGORY_TAX_COPY_MAX).optional(),
});

/** A line to add, optionally with its own treatment (issue #3047). */
const addTaxLineInput = taxLineInput.extend({
  taxTreatment: z.enum(TAX_TREATMENTS).optional(),
  taxPercentage: taxPercentageArg(),
});

/**
 * `list_categories` reads; `manage_categories` is a thin adapter over
 * `CategoryToolPrepService`, the methods the assistant's executor calls too.
 * A write proposes cards, and an approved card commits through
 * `AiActionsService.commitApproved`, the executors `/ai/actions/confirm`
 * uses, so a category write is validated once whichever surface approved it;
 * the MCP write cap is this tool's.
 */
@Injectable()
export class McpCategoriesTools {
  constructor(
    private readonly categoriesService: CategoriesService,
    private readonly prepService: CategoryToolPrepService,
    private readonly relayService: AiRelayService,
    private readonly actionBuilder: AiActionBuilderService,
    private readonly aiActions: AiActionsService,
    private readonly writeLimiter: McpWriteLimiter,
  ) {}

  register(server: McpServer) {
    server.registerTool(
      "list_categories",
      {
        title: "List categories",
        annotations: READ_ONLY,
        description:
          "The user's categories with their hierarchy, type and transaction counts. " +
          'Pass a row\'s `qualifiedName` ("Parent: Child") back to any other ' +
          "tool -- a bare child name shared by two parents is rejected, not " +
          "guessed.",
        inputSchema: z.object({
          type: z
            .enum(["expense", "income", "transfer", "all"])
            .optional()
            .describe("Defaults to 'all'."),
          search: z
            .string()
            .max(100)
            .optional()
            .describe(
              "Case-insensitive substring of the name. A match's parents come too, so the hierarchy stays readable.",
            ),
        }),
        outputSchema: getCategoriesOutput,
      },
      async (args, ctx) => {
        const user = resolveUserContext(ctx);
        if (!user) return toolError("No user context");
        const check = requireScope(user.scopes, "read");
        if (check.error) return check.result;

        try {
          const data = await this.categoriesService.getLlmCategories(
            user.userId,
            { type: args.type, search: args.search },
          );
          return toolResult(data);
        } catch (err: unknown) {
          return safeToolError(err);
        }
      },
    );

    server.registerTool(
      "manage_categories",
      {
        title: "Manage categories",
        annotations: WRITE,
        description:
          "Create, edit or delete categories with every setting: parent, " +
          "type, look, group, Mark as (markAs), abbreviation and tax " +
          "reporting. `category` is a name, qualifiedName or abbreviation " +
          "(a create's new name). A subcategory has its parent's type; " +
          "markAs and taxTreatment must fit the type. Update: only what " +
          "changes; empty strings clear, an empty parent makes it top-level. " +
          "Tax lines name a tax form and its line (name or number); removing " +
          "a form without line removes all its lines. Delete: one in use " +
          "needs reassignTo, a category or 'Uncategorized'; one with " +
          "subcategories is refused.",
        inputSchema: z.object({
          operation: manageOperation(),
          items: itemsArray(
            z.object({
              category: z.string().max(CATEGORY_REF_MAX),
              newName: z.string().max(CATEGORY_NAME_MAX).optional(),
              parent: z.string().max(CATEGORY_REF_MAX).optional(),
              type: z.enum(CATEGORY_TYPES).optional(),
              description: z.string().max(CATEGORY_DESCRIPTION_MAX).optional(),
              color: z.string().max(7).optional().describe("#RRGGBB"),
              icon: z.string().max(CATEGORY_ICON_MAX).optional(),
              autoSign: booleanArg()
                .nullable()
                .optional()
                .describe("null inherits."),
              group: z
                .string()
                .max(CATEGORY_GROUP_NAME_MAX)
                .optional()
                .describe("A category group's name."),
              markAs: z.enum([...BUDGET_MARKS, ""]).optional(),
              abbreviation: z
                .string()
                .max(CATEGORY_ABBREVIATION_MAX)
                .optional(),
              taxInclude: booleanArg().optional(),
              taxTreatment: z.enum([...TAX_TREATMENTS, ""]).optional(),
              taxPercentage: taxPercentageArg().describe("At most 2 decimals."),
              addTaxLines: z
                .array(addTaxLineInput)
                .max(MAX_CATEGORY_TAX_LINES)
                .optional(),
              removeTaxLines: z
                .array(taxLineInput)
                .max(MAX_CATEGORY_TAX_LINES)
                .optional(),
              applyTaxToDescendants: booleanArg().optional(),
              reassignTo: z.string().max(CATEGORY_REF_MAX).optional(),
            }),
          ),
          approvalMode: approvalMode(),
          dryRun: dryRun(),
        }),
        outputSchema: manageCategoriesOutput,
      },
      async (args, ctx) => {
        const user = resolveUserContext(ctx);
        if (!user) return toolError("No user context");
        const check = requireScope(user.scopes, "write");
        if (check.error) return check.result;

        try {
          // The assistant's rules, so both surfaces refuse alike (an update
          // with no change, a field the operation does not take).
          const shared = manageCategoriesSchema.safeParse({
            operation: args.operation,
            items: args.items,
          });
          if (!shared.success) {
            return toolError(
              shared.error.issues
                .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
                .join("; "),
            );
          }
          const operation = args.operation as ManageCategoryOperation;
          const items = shared.data.items as ManageCategoryRow[];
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
    operation: ManageCategoryOperation,
    item: ManageCategoryRow,
  ) {
    const preview = await this.prepService.prepareOne(userId, operation, item);
    const budget = await this.writeLimiter.reserve(userId, 1);
    if (budget) return budget;
    const action = this.actionBuilder.buildCategoryAction(userId, preview);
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
    await this.writeLimiter.record(userId, action.type, 1);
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
    operation: ManageCategoryOperation,
    items: ManageCategoryRow[],
    mode: ApprovalMode,
  ) {
    const prep = await this.prepService.prepareMany(userId, operation, items);
    if (prep.okPreviews.length === 0) {
      return toolError(
        `None of the category changes could be prepared.${describeSkippedRows(prep.skipped, items.length)}`,
      );
    }
    const batchOperation = prep.okPreviews[0].type;
    const budget = await this.writeLimiter.reserve(
      userId,
      prep.okPreviews.length,
    );
    if (budget) return budget;

    if (mode === "individual") {
      const cards = prep.okPreviews.map((p) =>
        this.actionBuilder.buildCategoryAction(userId, p),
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
        // Each card commits on its own: one refused at confirm (a category
        // changed since it was built) is reported by its item index and never
        // hides the cards already written.
        try {
          const result = await this.aiActions.commitApproved(
            userId,
            card.descriptor,
          );
          await this.writeLimiter.record(userId, card.type, 1);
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
      `Apply ${prep.okPreviews.length} category change(s) (${operation})?${prep.skipped.length ? ` (${prep.skipped.length} skipped)` : ""}`,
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
    await this.writeLimiter.record(userId, batchOperation, ids.length);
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
