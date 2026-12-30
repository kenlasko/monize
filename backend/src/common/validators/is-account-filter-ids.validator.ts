import { IsUUID } from "class-validator";

/**
 * The accounts a report or a list is narrowed to. Any UUID and not only a v4: a
 * filter that matches no account names the nil id (`NO_ACCOUNT_ID` on the
 * client), which finds no rows, because an empty list means every account. For
 * a read's filter only, never for an id something is written under.
 */
export function IsAccountFilterIds(): PropertyDecorator {
  return IsUUID("all", { each: true });
}
