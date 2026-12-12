import type { UpdatePayeeDto } from "../../payees/dto/update-payee.dto";
import type { MergePayeeDto } from "../../payees/dto/merge-payee.dto";
import type { PayeesService } from "../../payees/payees.service";
import type {
  BatchMergePayeeRow,
  BatchUpdatePayeeRow,
} from "./ai-action.types";

/**
 * The write requests a signed payee edit or merge commits, built in one place
 * for every commit path (the assistant's confirm, its batch rows, and every
 * MCP commit), so no path drops the alias edit or the backfill the card
 * showed.
 */
export function updatePayeeCommitArgs(
  d: BatchUpdatePayeeRow,
): Record<string, unknown> & UpdatePayeeDto {
  return {
    name: d.name,
    defaultCategoryId: d.defaultCategoryId,
    // Raw: undefined leaves the stored address alone, null clears it.
    website: d.website,
    address: d.address,
    email: d.email,
    phone: d.phone,
    ...(d.applyCategoryToTransactions
      ? { applyCategoryToTransactions: d.applyCategoryToTransactions }
      : {}),
  };
}

/**
 * Commit one signed payee edit: the field edit and its alias changes in the
 * edit's one transaction (`PayeesService.update`). `validate` is the confirm
 * path's REST DTO validation; the MCP direct commit passes none, as for its
 * other payee writes.
 */
export async function commitPayeeEdit(
  payeesService: PayeesService,
  userId: string,
  d: BatchUpdatePayeeRow,
  validate?: (plain: Record<string, unknown>) => Promise<UpdatePayeeDto>,
): ReturnType<PayeesService["update"]> {
  const args = updatePayeeCommitArgs(d);
  const dto = validate ? await validate(args) : args;
  if (!d.addAliases?.length && !d.removeAliasIds?.length) {
    return payeesService.update(userId, d.payeeId, dto);
  }
  return payeesService.update(userId, d.payeeId, dto, {
    ...(d.addAliases?.length ? { addAliases: d.addAliases } : {}),
    ...(d.removeAliasIds?.length ? { removeAliasIds: d.removeAliasIds } : {}),
  });
}

/** The `mergePayees` request a signed merge commits. */
export function mergePayeeCommitArgs(
  d: BatchMergePayeeRow,
): Record<string, unknown> & MergePayeeDto {
  return {
    sourcePayeeId: d.sourcePayeeId,
    targetPayeeId: d.targetPayeeId,
    addAsAlias: d.addAsAlias,
  };
}
