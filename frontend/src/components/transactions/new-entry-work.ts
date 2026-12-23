import { TransactionStatus } from "@/types/transaction";
import type { SplitRow } from "./split-rows";

/** What a blank new entry opened with, or was filled with by the form itself. */
export interface NewEntryPresets {
  accountId: string;
  date: string;
  payeeName: string;
  /** Categories the form put there: the host's, the payee's, an asset account's. */
  categoryIds: ReadonlyArray<string | null | undefined>;
}

/** What a new entry's fields hold now. */
export interface NewEntryFields {
  accountId?: string;
  date?: string;
  payeeName?: string | null;
  categoryId?: string;
  amount?: number;
  foreignAmount?: number;
  description?: string | null;
  referenceNumber?: string | null;
  status?: string;
  tagIds: readonly string[];
  splits: readonly SplitRow[];
  transferToAccountId: string;
  transferTargetAmount?: number;
  transferPayeeName: string;
  stagedFileCount: number;
}

/** A split line someone has filled in, unlike the empty pair Split opens with. */
function splitHoldsWork(split: SplitRow): boolean {
  return (
    split.splitType !== "category" ||
    !!split.categoryId ||
    !!split.amount ||
    !!split.memo ||
    !!split.tagIds?.length
  );
}

/**
 * Whether a blank new entry holds anything the reader entered, so that
 * replacing it asks first (issue #3254).
 *
 * react-hook-form's `isDirty` cannot answer this. It is true of an untouched
 * entry once the form has written the account's currency or an asset account's
 * category, and it never sees the tags, split lines, transfer fields, foreign
 * amount and files, which are not form fields. So the values themselves are
 * read: a field counts when it holds something other than what the form put
 * there. An amount of zero is an empty amount.
 */
export function newEntryHoldsWork(
  fields: NewEntryFields,
  presets: NewEntryPresets,
): boolean {
  return (
    !!fields.amount ||
    !!fields.foreignAmount ||
    !!fields.description ||
    !!fields.referenceNumber ||
    (fields.payeeName || "") !== presets.payeeName ||
    (!!fields.categoryId && !presets.categoryIds.includes(fields.categoryId)) ||
    (fields.accountId || "") !== presets.accountId ||
    (fields.date || "") !== presets.date ||
    fields.status !== TransactionStatus.UNRECONCILED ||
    fields.tagIds.length > 0 ||
    fields.splits.some(splitHoldsWork) ||
    !!fields.transferToAccountId ||
    !!fields.transferTargetAmount ||
    !!fields.transferPayeeName ||
    fields.stagedFileCount > 0
  );
}
