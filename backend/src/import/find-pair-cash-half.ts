import { EntityManager, In, IsNull, Not } from "typeorm";
import { pairCashHalfNames } from "../accounts/account-name.util";
import { Account, AccountSubType } from "../accounts/entities/account.entity";

/**
 * The cash account of the investment pair a file names by its base ("TFSA"),
 * whichever language or wording its suffix was stored in.
 *
 * A pair missed here is created a second time and the file's rows are booked
 * there. An open pair is preferred to a closed one, then the order of
 * `pairCashHalfNames`, then the older account. The import wizard applies the
 * same order (`matchAccountByName` in
 * `frontend/src/app/import/import-matching.ts`), or one file would be split
 * across two pairs.
 *
 * With no linked pair, an account called exactly "<base> - Cash" still counts,
 * whatever it is. Another language's word is no such evidence, so an unlinked
 * account carrying one is left alone.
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
      linkedAccountId: Not(IsNull()),
      name: In(names),
    },
    order: { createdAt: "ASC", id: "ASC" },
  });
  for (const closed of [false, true]) {
    for (const name of names) {
      const match = halves.find(
        (half) => Boolean(half.isClosed) === closed && half.name === name,
      );
      if (match) return match;
    }
  }
  return manager.findOne(Account, {
    where: { userId, name: `${baseName} - Cash` },
  });
}
