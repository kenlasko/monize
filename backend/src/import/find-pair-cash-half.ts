import { EntityManager, In } from "typeorm";
import { pairCashHalfNames } from "../accounts/account-name.util";
import { Account, AccountSubType } from "../accounts/entities/account.entity";

/**
 * The cash half of the investment pair a file names by its base ("TFSA"),
 * whichever language or wording its suffix was stored in.
 *
 * A pair missed here is created a second time and the file's rows are booked
 * there. When several pairs share the base, the order of `pairCashHalfNames`
 * decides, then the older account, so a repeated import lands in one place.
 */
export async function findPairCashHalf(
  manager: EntityManager,
  userId: string,
  baseName: string,
): Promise<Account | null> {
  const names = pairCashHalfNames(baseName);
  const halves = await manager.find(Account, {
    where: {
      userId,
      accountSubType: AccountSubType.INVESTMENT_CASH,
      name: In(names),
    },
    order: { createdAt: "ASC", id: "ASC" },
  });
  for (const name of names) {
    const match = halves.find((half) => half.name === name);
    if (match) return match;
  }
  return null;
}
