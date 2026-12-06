import type { EntityManager } from "typeorm";
import { NumberT, numberFormatterFor } from "../common/number-locale.util";
import { UserPreference } from "./entities/user-preference.entity";

/**
 * The number formatter for text addressed to `userId`, from their stored
 * `numberFormat` and `language` (no row: the default locale). Reads only those
 * two columns, never the reporting currency.
 */
export async function numberFormatterForUser(
  manager: EntityManager,
  userId: string,
): Promise<NumberT> {
  const prefs = await manager.getRepository(UserPreference).findOne({
    where: { userId },
    select: ["userId", "numberFormat", "language"],
  });
  return numberFormatterFor(prefs?.numberFormat, prefs?.language);
}
