import { ConflictException } from "@nestjs/common";
import { tr } from "../i18n/translate";
import { RULE_RUN_ENTITY_TYPE } from "./rule-run-undo";
import { SCHEDULED_POSTING_ENTITY_TYPE } from "../scheduled-transactions/scheduled-posting-history";

/**
 * Every entity type an undo entry can be recorded for. `executeUndo` in
 * `action-history.service.ts` switches over it exhaustively (redo inverts the
 * entry and runs the same switch), so a type added here without a handler
 * does not compile, and `record` accepts no other: Undo takes the newest entry
 * whatever it is, so one type it cannot handle refused every Undo until that
 * entry aged out.
 *
 * `ActionHistory.entityType` stays a plain string: rows already stored are
 * read back as they are, and an unknown one is refused by name.
 */
export type ActionHistoryEntityType =
  | "transaction"
  | "transfer"
  | "category"
  | "payee"
  | "tag"
  | "account"
  | "scheduled_transaction"
  | "security"
  | "investment_transaction"
  | "budget"
  | "custom_report"
  | "institution"
  | "investment_report"
  | "bulk_transaction"
  | typeof RULE_RUN_ENTITY_TYPE
  | typeof SCHEDULED_POSTING_ENTITY_TYPE;

/** Keyed by the union, so a member missing here does not compile either. */
const ACTION_HISTORY_ENTITY_TYPES: Readonly<
  Record<ActionHistoryEntityType, true>
> = {
  transaction: true,
  transfer: true,
  category: true,
  payee: true,
  tag: true,
  account: true,
  scheduled_transaction: true,
  security: true,
  investment_transaction: true,
  budget: true,
  custom_report: true,
  institution: true,
  investment_report: true,
  bulk_transaction: true,
  [RULE_RUN_ENTITY_TYPE]: true,
  [SCHEDULED_POSTING_ENTITY_TYPE]: true,
};

export function isActionHistoryEntityType(
  value: string,
): value is ActionHistoryEntityType {
  return Object.prototype.hasOwnProperty.call(
    ACTION_HISTORY_ENTITY_TYPES,
    value,
  );
}

/** The refusal of an entry whose stored type no handler knows. */
export function undoNotSupportedFor(entityType: string): ConflictException {
  return new ConflictException(
    tr(
      "errors.actionHistory.undoNotSupportedForEntityType",
      `Undo not supported for entity type: ${entityType}`,
      { entityType },
    ),
  );
}
