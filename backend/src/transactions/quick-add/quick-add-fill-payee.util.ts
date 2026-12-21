/**
 * The payee of a Quick Add entry (`docs/specs/quick-add.md`, "Leftover
 * words"): resolved before the rest of the fill because its history fills
 * the account, the category and the kind. With no payee typed, the typed or
 * pinned category's recent payees suggest one ("Filling what was not typed").
 */
import type { QuickAddReading } from "./quick-add-parse.util";
import type {
  QuickAddCandidatePayee,
  QuickAddPayeeRef,
} from "./quick-add.types";
import {
  QUICK_ADD_PAYEE_NAME_MAX_LENGTH,
  QuickAddPayeeResolution,
  QuickAddPins,
  QuickAddUsage,
  clearedField,
  field,
  payeeRef,
  rankByUsage,
  withoutIds,
} from "./quick-add-fill-shared.util";

/** Leftover words cut at a word boundary to `max` characters, the rest returned. */
function splitAtWord(words: string, max: number): [string, string | null] {
  if (words.length <= max) return [words, null];
  const parts = words.split(" ");
  const kept: string[] = [];
  for (const part of parts) {
    if ([...kept, part].join(" ").length > max) break;
    kept.push(part);
  }
  const head = kept.length > 0 ? kept.join(" ") : words.slice(0, max);
  const rest = words.slice(head.length).trim();
  return [head, rest === "" ? null : rest];
}

/**
 * The memo beside a payee the reader pinned (or cleared): the words that
 * produced the text's own payee are replaced by the pin, so they are not the
 * memo. A payee read from the text already left them out of the leftover;
 * without one, the leftover was the new payee's name, and only what did not
 * fit in a name is left.
 */
function memoBesidePinnedPayee(reading: QuickAddReading): string | null {
  if (reading.payee || !reading.leftover) return reading.leftover;
  return splitAtWord(reading.leftover, QUICK_ADD_PAYEE_NAME_MAX_LENGTH)[1];
}

/**
 * The payee: pinned, else cleared, else typed (a whole name or alias), else
 * inferred (a typed word starting payee names, ranked by use; a tie is
 * ambiguous), else the leftover words as a new payee. With a payee, the
 * leftover is the memo.
 */
export function resolveQuickAddPayee(
  reading: QuickAddReading,
  pins: QuickAddPins,
  usage: QuickAddUsage,
): QuickAddPayeeResolution {
  const collisions = rankByUsage(reading.payeeAlternatives, usage);
  if (pins.payee) {
    return {
      field: field(payeeRef(pins.payee), "pinned"),
      payee: pins.payee,
      memo: memoBesidePinnedPayee(reading),
    };
  }
  if (pins.payeeName) {
    return {
      field: field({ id: null, name: pins.payeeName }, "pinned"),
      payee: null,
      memo: memoBesidePinnedPayee(reading),
    };
  }
  if (pins.clearPayee) {
    return {
      field: clearedField<QuickAddPayeeRef>(),
      payee: null,
      memo: memoBesidePinnedPayee(reading),
    };
  }
  if (reading.payee) {
    const ranked = rankByUsage(reading.payee.candidates, usage);
    const top = ranked[0];
    const tie =
      ranked.length > 1 &&
      (usage.get(ranked[1].id) ?? 0) === (usage.get(top.id) ?? 0);
    const ambiguous = reading.payee.partial ? tie : ranked.length > 1;
    const alternatives = withoutIds(
      [...ranked.slice(1), ...collisions],
      [top.id],
    );
    return {
      field: field(
        payeeRef(top),
        reading.payee.partial ? "inferred" : "typed",
        alternatives.map(payeeRef),
        ambiguous,
      ),
      payee: top,
      memo: reading.leftover,
    };
  }
  if (reading.leftover) {
    const [name, memo] = splitAtWord(
      reading.leftover,
      QUICK_ADD_PAYEE_NAME_MAX_LENGTH,
    );
    return {
      field: field({ id: null, name }, "typed", collisions.map(payeeRef)),
      payee: null,
      memo,
    };
  }
  return {
    field: field<QuickAddPayeeRef>(null, "none", collisions.map(payeeRef)),
    payee: null,
    memo: null,
  };
}

/**
 * A payee nothing typed decided, suggested from the category's recent rows
 * (#3192): `44.55 groceries` names no payee, so the payee the reader last
 * used for Groceries is the guess (`inferred`), and the category's other
 * recent payees, most recent first, lead the alternatives the payee chip
 * floats to the top.
 *
 * - Only an unresolved payee (no payee read, no leftover name, nothing pinned
 *   or cleared) is suggested; any other resolution, and a category with no
 *   recent payee the reader still has active, is returned as it came.
 * - A typed word that also names a payee (a collision the reading set aside
 *   for the category) is the reader's own word: it is not replaced by a guess.
 *   The value stays none, and the category's recent payees follow it in the
 *   alternatives.
 * - A guessed payee fills only the payee: `payee` stays null, so its history
 *   does not move the account or the kind, which stay what they were with no
 *   payee (the register's account, or the last one used).
 */
export function suggestPayeeFromCategory(
  resolution: QuickAddPayeeResolution,
  recentPayeeIds: readonly string[],
  payees: ReadonlyMap<string, QuickAddCandidatePayee>,
): QuickAddPayeeResolution {
  if (resolution.field.value !== null || resolution.field.source !== "none") {
    return resolution;
  }
  const recent = recentPayeeIds
    .map((id) => payees.get(id))
    .filter((p): p is QuickAddCandidatePayee => p !== undefined)
    .map(payeeRef);
  if (recent.length === 0) return resolution;
  const collisions = resolution.field.alternatives;
  if (collisions.length > 0) {
    return {
      ...resolution,
      field: field<QuickAddPayeeRef>(
        null,
        "none",
        withoutIds([...collisions, ...recent], []),
      ),
    };
  }
  const [top, ...others] = recent;
  return {
    field: field(top, "inferred", others),
    payee: null,
    memo: resolution.memo,
  };
}
