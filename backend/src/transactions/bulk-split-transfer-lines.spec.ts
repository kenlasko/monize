import { EntityManager } from "typeorm";
import {
  readShownTransferLines,
  transferLinePartners,
} from "./bulk-split-transfer-lines";

describe("bulk-split-transfer-lines", () => {
  const userId = "user-1";
  const managerWith = (rows: unknown) => {
    const query = jest.fn().mockResolvedValue(rows);
    return { m: { query } as unknown as EntityManager, query };
  };

  describe("readShownTransferLines", () => {
    it("reads nothing for no parents", async () => {
      const { m, query } = managerWith([]);
      expect(await readShownTransferLines(m, userId, [], {})).toEqual([]);
      expect(query).not.toHaveBeenCalled();
    });

    it("reads only transfer lines, scoped through the parent, with no filter unrestricted", async () => {
      const { m, query } = managerWith([
        { id: "line-1", parentId: "p-1", linkedTransactionId: "leg-1" },
        { id: "line-2", parentId: "p-1", linkedTransactionId: null },
      ]);
      const lines = await readShownTransferLines(m, userId, ["p-1"], {});
      expect(lines).toEqual([
        { id: "line-1", parentId: "p-1", linkedTransactionId: "leg-1" },
        { id: "line-2", parentId: "p-1", linkedTransactionId: null },
      ]);
      const [sql, params] = query.mock.calls[0];
      expect(sql).toContain("s.transfer_account_id IS NOT NULL");
      expect(sql).toContain("t.user_id = $1");
      // The linked row is named only when it is the same person's.
      expect(sql).toContain("l.user_id = $1");
      expect(params).toEqual([userId, ["p-1"], null, null, null, null, null]);
    });

    it("passes every narrowing the filter carries", async () => {
      const { m, query } = managerWith(undefined);
      const lines = await readShownTransferLines(m, userId, ["p-1"], {
        categoryIds: ["cat-1"],
        amountFrom: -200,
        amountTo: -50,
        splitIds: ["line-1"],
        tagIds: ["tag-1"],
      });
      expect(lines).toEqual([]);
      expect(query.mock.calls[0][1]).toEqual([
        userId,
        ["p-1"],
        ["cat-1"],
        -200,
        -50,
        ["line-1"],
        ["tag-1"],
      ]);
    });

    it("reads the range as the register's direction does", async () => {
      const { m, query } = managerWith([]);
      await readShownTransferLines(m, userId, ["p-1"], {
        amountFrom: 20,
        amountTo: 30,
        amountDirection: "out",
      });
      const [sql, params] = query.mock.calls[0];
      expect(sql).toContain("ABS(s.amount) >= $4::numeric");
      expect(sql).toContain("ABS(s.amount) <= $5::numeric");
      expect(sql).toContain("s.amount < 0");
      expect(params.slice(3, 5)).toEqual([20, 30]);
    });

    it("treats an empty tag filter as none", async () => {
      const { m, query } = managerWith([]);
      await readShownTransferLines(m, userId, ["p-1"], { tagIds: [] });
      expect(query.mock.calls[0][1][6]).toBeNull();
    });
  });

  describe("transferLinePartners", () => {
    it("names each line and, when there is one, the row it created", () => {
      expect(
        transferLinePartners([
          { id: "line-1", parentId: "p-1", linkedTransactionId: "leg-1" },
          { id: "line-2", parentId: "p-2", linkedTransactionId: null },
        ]),
      ).toEqual([
        { kind: "line", id: "line-1", parentId: "p-1" },
        { kind: "leg", id: "leg-1" },
        { kind: "line", id: "line-2", parentId: "p-2" },
      ]);
    });
  });
});
