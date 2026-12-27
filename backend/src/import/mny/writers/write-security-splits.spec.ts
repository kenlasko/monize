import { EntityManager } from "typeorm";
import {
  SecuritySplit,
  SecuritySplitSource,
} from "../../../securities/entities/security-split.entity";
import { writeSecuritySplits } from "./write-security-splits";

/** An insert builder that records its chain, so the spec can read the values. */
function managerDouble() {
  const builder: Record<string, jest.Mock> = {};
  for (const step of ["insert", "into", "values", "orIgnore"]) {
    builder[step] = jest.fn(() => builder);
  }
  builder.execute = jest.fn().mockResolvedValue(undefined);
  return {
    builder,
    manager: {
      createQueryBuilder: jest.fn(() => builder),
    } as unknown as EntityManager,
  };
}

const split = (securityHandle: number, splitDate = "2026-10-27") => ({
  securityHandle,
  splitDate,
  newShares: 2,
  oldShares: 1,
});

describe("writeSecuritySplits", () => {
  it("records each split on the security the import wrote, and skips a stored date", async () => {
    const { builder, manager } = managerDouble();

    await writeSecuritySplits(
      manager,
      "user-1",
      [split(1), split(1, "2026-10-28")],
      new Map([[1, "sec-1"]]),
    );

    const row = {
      userId: "user-1",
      securityId: "sec-1",
      newShares: 2,
      oldShares: 1,
      source: SecuritySplitSource.MICROSOFT_MONEY,
    };
    expect(builder.into).toHaveBeenCalledWith(SecuritySplit);
    expect(builder.values).toHaveBeenCalledWith([
      { ...row, splitDate: "2026-10-27" },
      { ...row, splitDate: "2026-10-28" },
    ]);
    // ON CONFLICT DO NOTHING: a second import keeps the stored entry.
    expect(builder.orIgnore).toHaveBeenCalledTimes(1);
  });

  it("runs no query when no split names a security that was written", async () => {
    const { manager } = managerDouble();

    await writeSecuritySplits(manager, "user-1", [split(9)], new Map());
    await writeSecuritySplits(manager, "user-1", [], new Map([[1, "sec-1"]]));

    expect(manager.createQueryBuilder).not.toHaveBeenCalled();
  });
});
