import { EntityManager } from "typeorm";
import {
  type CategoryPartner,
  findCategoryPartners,
  isCategoryPartnerRecord,
  lockRowsWithCategoryPartners,
  undoCategoryPartner,
  writeCategoryPartner,
  writeCategoryPartners,
} from "./transfer-category-partner";

/** INV-CATEGORY-002: the other side of a transfer, written and undone. */
describe("transfer category partner", () => {
  const managerAnswering = (held: string | null, reconciled = false) => {
    const query = jest.fn(async (sql: string) => {
      if (sql.includes("SELECT category_id")) return [{ category_id: held }];
      if (sql.includes("status = $3")) {
        return reconciled ? [{ status: "RECONCILED" }] : [];
      }
      return [];
    });
    const m = {
      query,
      getRepository: () => ({
        findOne: jest
          .fn()
          .mockResolvedValue({ lockReconciledTransactions: true }),
      }),
    } as unknown as EntityManager;
    return { m, query };
  };
  const updates = (query: jest.Mock) =>
    query.mock.calls.filter(([sql]: [string]) => sql.startsWith("UPDATE"));

  it("writes the other leg only when it holds another category, and records both values", async () => {
    const { m, query } = managerAnswering("cat-old");
    const written = await writeCategoryPartner(
      m,
      "user-1",
      { kind: "leg", id: "leg-2" },
      "cat-new",
    );
    expect(written).toEqual({
      before: { kind: "leg", id: "leg-2", categoryId: "cat-old" },
      after: { kind: "leg", id: "leg-2", categoryId: "cat-new" },
    });
    expect(updates(query)).toHaveLength(1);

    const same = managerAnswering("cat-new");
    await expect(
      writeCategoryPartner(
        same.m,
        "user-1",
        { kind: "leg", id: "leg-2" },
        "cat-new",
      ),
    ).resolves.toBeNull();
    expect(updates(same.query)).toHaveLength(0);
  });

  it("refuses an undo that would rewrite a reconciled other side, writing nothing", async () => {
    const { m, query } = managerAnswering("cat-new", true);
    await expect(
      undoCategoryPartner(m, "user-1", {
        kind: "line",
        id: "line-1",
        parentId: "parent-1",
        categoryId: "cat-old",
      }),
    ).rejects.toThrow();
    expect(updates(query)).toHaveLength(0);
  });

  it("locks a partner line's split parent before the rows, and the other legs ascending with them", async () => {
    // The order the forward write took them (`common/db/locks.ts`), so an
    // undo and an edit of the other side cannot deadlock.
    const query = jest.fn(async (_sql: string, params: unknown[]) =>
      (params[0] as string[]).map((id) => ({ id })),
    );
    const m = { query } as unknown as EntityManager;
    const locked = await lockRowsWithCategoryPartners(
      m,
      "user-1",
      ["row-b"],
      [
        { kind: "line", id: "line-1", parentId: "parent-1", categoryId: null },
        { kind: "leg", id: "leg-a", categoryId: null },
      ],
    );
    const locks = query.mock.calls
      .filter(([sql]) => sql.includes("FOR UPDATE"))
      .map(([, params]) => params[0]);
    expect(locks).toEqual([["parent-1"], ["leg-a", "row-b"]]);
    expect([...locked.keys()]).toEqual(["leg-a", "row-b"]);
  });

  it("reads only a well-formed record from a history snapshot", () => {
    expect(
      isCategoryPartnerRecord({ kind: "leg", id: "x", categoryId: null }),
    ).toBe(true);
    expect(
      isCategoryPartnerRecord({ kind: "row", id: "x", categoryId: null }),
    ).toBe(false);
    expect(isCategoryPartnerRecord(undefined)).toBe(false);
  });
  describe("in a batch (issue #3067)", () => {
    /**
     * A manager over a few legs and split lines, each with the category it
     * holds, the account of the row written and, for a line, its parent.
     */
    const batchManager = (
      held: Record<string, string | null>,
      reconciled = false,
    ) => {
      const query = jest.fn(async (sql: string, params: unknown[]) => {
        if (sql.startsWith("SELECT") && sql.includes("category_id AS")) {
          return (params[0] as string[])
            .filter((id) => id in held)
            .map((id) => ({
              id,
              categoryId: held[id],
              accountId: `account-of-${id}`,
            }));
        }
        if (sql.includes("status = $3")) {
          return reconciled ? [{ status: "RECONCILED" }] : [];
        }
        return [];
      });
      const m = {
        query,
        getRepository: () => ({
          findOne: jest
            .fn()
            .mockResolvedValue({ lockReconciledTransactions: true }),
        }),
      } as unknown as EntityManager;
      return { m, query };
    };
    const legs = (n: number): CategoryPartner[] =>
      Array.from({ length: n }, (_, i) => ({ kind: "leg", id: `leg-${i}` }));
    const lines = (n: number): CategoryPartner[] =>
      Array.from({ length: n }, (_, i) => ({
        kind: "line",
        id: `line-${i}`,
        parentId: `parent-${i}`,
      }));
    const heldBy = (partners: CategoryPartner[], categoryId: string | null) =>
      Object.fromEntries(partners.map((p) => [p.id, categoryId]));

    it("writes any number of partners in the same handful of statements", async () => {
      // 714 split parents, each a transfer line and the row it created, used
      // to cost four round trips a partner; over a remote database that
      // outlasted the request and nothing was written.
      const count = async (n: number) => {
        const partners = [...lines(n), ...legs(n)];
        const { m, query } = batchManager(heldBy(partners, "cat-old"));
        const written = await writeCategoryPartners(
          m,
          "user-1",
          partners,
          "cat-new",
        );
        expect(written).toHaveLength(2 * n);
        return query.mock.calls.length;
      };
      const small = await count(2);
      expect(await count(714)).toBe(small);
      expect(small).toBeLessThanOrEqual(5);
    });

    it("writes only the partners holding another category, once each, and records what they held", async () => {
      const partners: CategoryPartner[] = [
        { kind: "line", id: "line-1", parentId: "parent-1" },
        { kind: "leg", id: "leg-1" },
        { kind: "leg", id: "leg-1" },
        { kind: "leg", id: "leg-same" },
        { kind: "leg", id: "leg-gone" },
      ];
      const { m, query } = batchManager({
        "line-1": null,
        "leg-1": "cat-old",
        "leg-same": "cat-new",
      });
      const written = await writeCategoryPartners(
        m,
        "user-1",
        partners,
        "cat-new",
      );
      expect(written).toEqual([
        {
          partner: { kind: "line", id: "line-1", parentId: "parent-1" },
          before: null,
          accountId: "account-of-line-1",
        },
        {
          partner: { kind: "leg", id: "leg-1" },
          before: "cat-old",
          accountId: "account-of-leg-1",
        },
      ]);
      const writes = updates(query).map(([sql, params]) => [
        sql.includes("transaction_splits") ? "lines" : "legs",
        params[1],
      ]);
      expect(writes).toEqual([
        ["legs", ["leg-1"]],
        ["lines", ["line-1"]],
      ]);
      // The reconciled lock is asked of the other leg and the line's parent.
      const lockCheck = query.mock.calls.find(([sql]) =>
        sql.includes("status = $3"),
      );
      expect(lockCheck?.[1][0]).toEqual(["parent-1", "leg-1"]);
    });

    it("refuses the whole batch when one partner is reconciled, writing none of it", async () => {
      const partners = [...lines(3), ...legs(3)];
      const { m, query } = batchManager(heldBy(partners, "cat-old"), true);
      await expect(
        writeCategoryPartners(m, "user-1", partners, "cat-new"),
      ).rejects.toThrow();
      expect(updates(query)).toHaveLength(0);
    });

    it("writes nothing, and asks nothing more, when every partner already holds the category", async () => {
      const partners = [...lines(2), ...legs(2)];
      const { m, query } = batchManager(heldBy(partners, "cat-new"));
      await expect(
        writeCategoryPartners(m, "user-1", partners, "cat-new"),
      ).resolves.toEqual([]);
      expect(query).toHaveBeenCalledTimes(2);
    });

    it("finds each row's partner in two statements: the line linking it first, else the leg linking it back", async () => {
      const rows = [
        { id: "row-line", isTransfer: true, linkedTransactionId: "parent-x" },
        { id: "row-leg", isTransfer: true, linkedTransactionId: "leg-b" },
        { id: "row-oneway", isTransfer: true, linkedTransactionId: "leg-c" },
        { id: "row-plain", isTransfer: false, linkedTransactionId: null },
        { id: "row-orphan", isTransfer: true, linkedTransactionId: null },
      ];
      const query = jest.fn(async (sql: string, _params: unknown[]) => {
        if (sql.includes("FROM transaction_splits")) {
          return [{ id: "line-1", parentId: "parent-1", rowId: "row-line" }];
        }
        return [
          { id: "leg-b", rowId: "row-leg" },
          // Links another row: not this one's other leg.
          { id: "leg-c", rowId: "someone-else" },
        ];
      });
      const m = { query } as unknown as EntityManager;
      await expect(findCategoryPartners(m, "user-1", rows)).resolves.toEqual([
        { kind: "line", id: "line-1", parentId: "parent-1" },
        { kind: "leg", id: "leg-b" },
      ]);
      expect(query).toHaveBeenCalledTimes(2);
      // Only the rows with no line are looked up as legs.
      expect(query.mock.calls[1]?.[1]?.[0]).toEqual(["leg-b", "leg-c"]);
    });

    it("asks nothing of a batch with no transfer row", async () => {
      const query = jest.fn();
      const m = { query } as unknown as EntityManager;
      await expect(
        findCategoryPartners(m, "user-1", [{ id: "row-1", isTransfer: false }]),
      ).resolves.toEqual([]);
      expect(query).not.toHaveBeenCalled();
    });
  });
});
