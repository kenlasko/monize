import { ForbiddenException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import {
  countPlanKindsNaming,
  refuseDelegateDeleteOfPlanReference,
} from "./retirement-plan-delegate-deletes";

const managerAnswering = (rows: unknown) =>
  ({ query: jest.fn().mockResolvedValue(rows) }) as unknown as EntityManager & {
    query: jest.Mock;
  };

describe("retirement plan kinds naming a row a delegate deletes", () => {
  it("counts the owner's kinds naming the row in the given column", async () => {
    const m = managerAnswering([{ count: 2 }]);
    await expect(
      countPlanKindsNaming(m, "user-1", "payee_id", "p-1"),
    ).resolves.toBe(2);
    const [sql, params] = m.query.mock.calls[0];
    expect(sql).toContain("FROM retirement_plan_kinds");
    expect(sql).toContain("payee_id = $2");
    expect(params).toEqual(["user-1", "p-1"]);
  });

  it("reads no row as none", async () => {
    await expect(
      countPlanKindsNaming(managerAnswering([]), "user-1", "category_id", "c"),
    ).resolves.toBe(0);
    await expect(
      countPlanKindsNaming(
        managerAnswering(undefined),
        "user-1",
        "category_id",
        "c",
      ),
    ).resolves.toBe(0);
  });

  it("refuses a delegate while any kind names the row, naming no plan or count", async () => {
    const error = await refuseDelegateDeleteOfPlanReference(
      managerAnswering([{ count: 3 }]),
      "user-1",
      "category_id",
      "c-1",
      true,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).message).toBe(
      "The owner's retirement plans use this, so only the owner can delete it",
    );
  });

  it("lets a delegate through when no kind names the row", async () => {
    await expect(
      refuseDelegateDeleteOfPlanReference(
        managerAnswering([{ count: 0 }]),
        "user-1",
        "payee_id",
        "p-1",
        true,
      ),
    ).resolves.toBeUndefined();
  });

  it("never counts for the owner, whose delete clears the kind and records it", async () => {
    const m = managerAnswering([{ count: 5 }]);
    await expect(
      refuseDelegateDeleteOfPlanReference(
        m,
        "user-1",
        "payee_id",
        "p-1",
        false,
      ),
    ).resolves.toBeUndefined();
    expect(m.query).not.toHaveBeenCalled();
  });
});
