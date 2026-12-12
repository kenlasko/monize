import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { EntityManager, In } from "typeorm";
import { tr } from "../i18n/translate";
import { stripHtml } from "../common/sanitization.util";
import { PayeeAlias } from "./entities/payee-alias.entity";
import { aliasesConflict } from "./alias-overlap.util";
import { insertPayeeAliasIgnoringDuplicate } from "./insert-payee-alias.util";

/** An alias another payee (or this one) already holds, as conflicts read it. */
export interface HeldAlias {
  id: string;
  alias: string;
  payeeName: string | null;
}

/** The alias edit a payee preview resolved: texts to add, rows to remove. */
export interface ResolvedAliasChanges {
  add: string[];
  remove: { id: string; alias: string }[];
}

/** An alias as it would be stored: HTML stripped, trimmed, refused when empty. */
export function storableAlias(value: string): string {
  const alias = (stripHtml(value) ?? "").trim();
  if (!alias) {
    throw new BadRequestException(
      tr("errors.payees.aliasEmpty", "Alias cannot be empty"),
    );
  }
  return alias;
}

/** Every alias the user holds, with the name of the payee holding it. */
export async function loadHeldAliases(
  m: EntityManager,
  userId: string,
): Promise<HeldAlias[]> {
  const rows = await m.getRepository(PayeeAlias).find({
    where: { userId },
    relations: ["payee"],
  });
  return rows.map((row) => ({
    id: row.id,
    alias: row.alias,
    payeeName: row.payee?.name ?? null,
  }));
}

/**
 * The refusal `PayeesService.createAlias` applies, over a list: a candidate
 * equal (ignoring case) to a held alias is a duplicate, one either matches as
 * a pattern is an overlap. `held` is what the candidate is checked against;
 * an alias being removed in the same edit is left out of it by the caller.
 */
export function assertAliasAddable(
  candidate: string,
  held: readonly HeldAlias[],
): void {
  for (const existing of held) {
    const payeeName = existing.payeeName || "unknown";
    if (candidate.toLowerCase() === existing.alias.toLowerCase()) {
      throw new ConflictException(
        tr(
          "errors.payees.aliasDuplicate",
          `Alias "${candidate}" is already assigned to payee "${payeeName}"`,
          { alias: candidate, payeeName },
        ),
      );
    }
    if (aliasesConflict(candidate, existing.alias)) {
      throw new ConflictException(
        tr(
          "errors.payees.aliasOverlap",
          `Alias "${candidate}" overlaps with existing alias "${existing.alias}" on payee "${payeeName}". Consider modifying one of them.`,
          {
            alias: candidate,
            existingAlias: existing.alias,
            payeeName,
          },
        ),
      );
    }
  }
}

/**
 * Resolve the alias edit of one payee WITHOUT writing: the texts to add,
 * stored-form, and the payee's own alias rows to remove, matched ignoring
 * case. Refuses an alias to remove the payee does not hold, one named in both
 * lists, and an alias to add that duplicates or overlaps any alias the user
 * keeps after the edit -- including another alias added in the same edit.
 * The commit (`applyAliasChanges`) runs the same checks again inside its write.
 */
export async function resolveAliasChanges(
  m: EntityManager,
  userId: string,
  payee: { id: string; name: string },
  input: { addAliases?: readonly string[]; removeAliases?: readonly string[] },
): Promise<ResolvedAliasChanges> {
  const addTexts = (input.addAliases ?? []).map(storableAlias);
  const removeTexts = (input.removeAliases ?? []).map(storableAlias);
  if (addTexts.length === 0 && removeTexts.length === 0) {
    return { add: [], remove: [] };
  }

  for (const text of addTexts) {
    if (removeTexts.some((r) => r.toLowerCase() === text.toLowerCase())) {
      throw new BadRequestException(
        tr(
          "errors.payees.aliasAddAndRemove",
          `Alias "${text}" cannot be both added and removed`,
          { alias: text },
        ),
      );
    }
  }

  const held = await loadHeldAliases(m, userId);
  const own = await m.getRepository(PayeeAlias).find({
    where: { userId, payeeId: payee.id },
  });

  const remove: { id: string; alias: string }[] = [];
  for (const text of removeTexts) {
    const row = own.find((a) => a.alias.toLowerCase() === text.toLowerCase());
    if (!row) {
      throw new NotFoundException(
        tr(
          "errors.payees.aliasNotOnPayee",
          `Payee "${payee.name}" has no alias "${text}"`,
          { alias: text, payeeName: payee.name },
        ),
      );
    }
    if (!remove.some((r) => r.id === row.id)) {
      remove.push({ id: row.id, alias: row.alias });
    }
  }

  const removedIds = new Set(remove.map((r) => r.id));
  const kept: HeldAlias[] = held.filter((a) => !removedIds.has(a.id));
  const add: string[] = [];
  for (const text of addTexts) {
    assertAliasAddable(text, kept);
    add.push(text);
    // The next alias in the same edit is checked against this one too.
    kept.push({ id: "", alias: text, payeeName: payee.name });
  }
  return { add, remove };
}

/**
 * Write an alias edit inside the caller's transaction (`m` is the active
 * `withScopedDb` manager): delete the named rows of THIS payee, then insert
 * each new alias after the same checks the preview ran. A row already gone, a
 * conflict that appeared since the card was built, or a duplicate the unique
 * index catches is a refusal, and the caller's transaction rolls back with it,
 * so the edit is applied whole or not at all.
 */
export async function applyAliasChanges(
  m: EntityManager,
  userId: string,
  payee: { id: string; name: string },
  changes: {
    addAliases?: readonly string[];
    removeAliasIds?: readonly string[];
  },
): Promise<void> {
  const repo = m.getRepository(PayeeAlias);
  const removeIds = [...new Set(changes.removeAliasIds ?? [])];
  if (removeIds.length > 0) {
    const rows = await repo.find({
      where: { userId, payeeId: payee.id, id: In(removeIds) },
    });
    if (rows.length !== removeIds.length) {
      const missing = removeIds.find((id) => !rows.some((r) => r.id === id));
      throw new NotFoundException(
        tr(
          "errors.payees.aliasNotFound",
          `Alias with ID ${missing} not found`,
          {
            id: missing,
          },
        ),
      );
    }
    await repo.delete({ userId, payeeId: payee.id, id: In(removeIds) });
  }

  const addTexts = (changes.addAliases ?? []).map(storableAlias);
  if (addTexts.length === 0) return;
  const kept = await loadHeldAliases(m, userId);
  for (const [index, text] of addTexts.entries()) {
    assertAliasAddable(text, kept);
    const inserted = await insertPayeeAliasIgnoringDuplicate(
      m,
      repo.create({ payeeId: payee.id, userId, alias: text }),
      `payee_alias_edit_${index}`,
    );
    if (!inserted) {
      // A concurrent writer took the text between the check and the insert.
      throw new ConflictException(
        tr(
          "errors.payees.aliasDuplicate",
          `Alias "${text}" is already assigned to payee "unknown"`,
          { alias: text, payeeName: "unknown" },
        ),
      );
    }
    kept.push({ id: "", alias: text, payeeName: payee.name });
  }
}
