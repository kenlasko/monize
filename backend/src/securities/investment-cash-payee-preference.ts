import { EntityManager } from "typeorm";
import { UserPreference } from "../users/entities/user-preference.entity";

/**
 * Read the "description as the cash payee" preference (#2663) inside the
 * caller's transaction. Absent preferences row means off. Every writer of a
 * linked cash row reads it here and hands it to
 * `resolveInvestmentCashLegText`.
 */
export async function isDescriptionCashPayeeEnabled(
  manager: EntityManager,
  userId: string,
): Promise<boolean> {
  const prefs = await manager.getRepository(UserPreference).findOne({
    where: { userId },
    select: { userId: true, investmentDescriptionAsCashPayee: true },
  });
  return prefs?.investmentDescriptionAsCashPayee === true;
}
