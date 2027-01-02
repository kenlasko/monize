import type { RefRule } from "./support-backup-integrity";

/**
 * The scrub rules of a term deposit's references (docs/specs/term-deposits.md
 * section 4), kept apart from `support-backup-integrity.ts`, which is at the
 * repository's 800-line ceiling, and merged into its `REFS` by
 * `withSharedSupportRefs`.
 *
 * A term cannot outlive the security or account that is the deposit (ON DELETE
 * CASCADE), and it names exactly one of them, so an unset column is the other
 * kind of deposit, not a dangling link. It outlives the term it renews (ON
 * DELETE SET NULL).
 */
const TERM_DEPOSIT_REFS: RefRule[] = [
  { column: "security_id", refTable: "securities", onMissing: "dropRow" },
  { column: "account_id", refTable: "accounts", onMissing: "dropRow" },
  { column: "previous_id", refTable: "term_deposits", onMissing: "null" },
];

/** `core` with the term deposit rules added. */
export function withTermDepositRefs(
  core: Record<string, RefRule[]>,
): Record<string, RefRule[]> {
  return {
    ...core,
    term_deposits: [...(core.term_deposits ?? []), ...TERM_DEPOSIT_REFS],
  };
}
