import { EntityManager } from "typeorm";
import {
  SecuritySplit,
  SecuritySplitSource,
} from "../../../securities/entities/security-split.entity";
import type { MappedSecuritySplit } from "../model/mny-import-model";
import { INSERT_CHUNK_SIZE, chunk } from "./chunk";

/**
 * Records the file's stock splits in each security's split history
 * (`docs/specs/security-split-history.md` SSH-5). No holding changes.
 *
 * `ON CONFLICT DO NOTHING` on `uq_security_splits_security_date` keeps an entry
 * already stored for the date, so importing a file again adds nothing and a
 * correction the person made stays (SSH-3).
 */
export async function writeSecuritySplits(
  manager: EntityManager,
  userId: string,
  splits: readonly MappedSecuritySplit[],
  securityIdByHandle: ReadonlyMap<number, string>,
): Promise<void> {
  const rows = splits.flatMap((split) => {
    const securityId = securityIdByHandle.get(split.securityHandle);
    return securityId === undefined
      ? []
      : [
          {
            userId,
            securityId,
            splitDate: split.splitDate,
            newShares: split.newShares,
            oldShares: split.oldShares,
            source: SecuritySplitSource.MICROSOFT_MONEY,
          },
        ];
  });

  for (const batch of chunk(rows, INSERT_CHUNK_SIZE)) {
    await manager
      .createQueryBuilder()
      .insert()
      .into(SecuritySplit)
      .values(batch)
      .orIgnore()
      .execute();
  }
}
