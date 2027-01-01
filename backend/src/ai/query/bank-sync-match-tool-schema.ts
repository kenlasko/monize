import { z } from "zod";
import {
  BANK_ROW_DECISIONS,
  MAX_BANK_ROW_PROPOSALS,
} from "../../bank-sync/bank-row-decisions.types";

/** Longest reason a proposal keeps: one or two sentences in the inbox. */
export const BANK_ROW_REASON_MAX = 500;

export const BANK_SYNC_MATCH_OPERATIONS = ["list", "propose"] as const;

/**
 * One proposal. It names a row and a decision and nothing else: there is no
 * field for a date, an amount, a transaction to delete or a row to import, so
 * an assistant cannot ask for one (INV-BANKSYNC-005).
 */
export const bankRowProposalItem = z.object({
  rowId: z.string().uuid(),
  decision: z.enum(BANK_ROW_DECISIONS),
  reason: z.string().max(BANK_ROW_REASON_MAX).optional(),
});

export const bankRowProposalList = <T extends z.ZodTypeAny>(item: T) =>
  z
    .array(item)
    .min(1)
    .max(MAX_BANK_ROW_PROPOSALS)
    .optional()
    .describe("propose: one per row, with the reason the user reads.");

/** `bank_sync_matches`, shared by the in-app assistant and the MCP tool. */
export const bankSyncMatchesFields = z.object({
  operation: z.enum(BANK_SYNC_MATCH_OPERATIONS),
  proposals: bankRowProposalList(bankRowProposalItem),
});

export const bankSyncMatchesSchema = bankSyncMatchesFields.superRefine(
  (value, ctx) => {
    if (value.operation === "propose" && !value.proposals) {
      ctx.addIssue({
        code: "custom",
        path: ["proposals"],
        message: "proposals is required.",
      });
    }
  },
);
