import { ConflictException, NotFoundException } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import { requestContextStorage } from "../common/request-context";
import { sharedEntryFixture } from "./__fixtures__/shared-entry";
import { sharedGroupFixture } from "./__fixtures__/shared-group";
import { requireSharedGroup } from "./shared-db";
import {
  carryHeldSharedLink,
  type CashDirection,
  holdSharedLinkOf,
  linkRefusal,
  linkSharedTransaction,
  linkTransactionToEntry,
  type LinkTransactionFacts,
  readLinkedCounts,
  readRegisterLinks,
  requireLinkEntry,
} from "./shared-transaction-links";

jest.mock("./shared-db", () => ({
  ...jest.requireActual("./shared-db"),
  requireSharedGroup: jest.fn(),
}));

const payment: LinkTransactionFacts = {
  isTransfer: false,
  isVoid: false,
  isInvestment: false,
  isSplitLine: false,
  isBooked: false,
  direction: -1,
};
const entry = (direction: CashDirection, isReversed = false) => ({
  direction,
  isReversed,
});

describe("linkRefusal (shared-expense-links design section 5)", () => {
  it.each([
    ["isTransfer", "linkTransfer"],
    ["isVoid", "linkVoid"],
    ["isInvestment", "linkInvestment"],
    ["isSplitLine", "linkSplitLine"],
    ["isBooked", "linkBooked"],
  ])("refuses a transaction that %s", (fact, refusal) => {
    expect(linkRefusal({ ...payment, [fact]: true }, entry(-1))).toBe(refusal);
  });

  it("refuses an amount of zero, a reversed entry and an entry that moved none of the reader's money", () => {
    expect(linkRefusal({ ...payment, direction: 0 }, entry(-1))).toBe(
      "linkZero",
    );
    expect(linkRefusal(payment, entry(-1, true))).toBe("linkReversed");
    expect(linkRefusal(payment, entry(0))).toBe("linkNoMoney");
  });

  it("needs the two directions to agree and says which one is wanted", () => {
    const deposit = { ...payment, direction: 1 as const };
    expect(linkRefusal(payment, entry(-1))).toBeNull();
    expect(linkRefusal(deposit, entry(1))).toBeNull();
    expect(linkRefusal(deposit, entry(-1))).toBe("linkNeedsPayment");
    expect(linkRefusal(payment, entry(1))).toBe("linkNeedsDeposit");
  });
});

describe("linkSharedTransaction", () => {
  const target = { groupId: "group", entryId: "entry" };
  /** Answers each statement by what it reads; `held` is read twice. */
  const manager = (
    held: (object | null)[],
    { transaction = true, inserted = true } = {},
  ) => {
    const reads = [...held];
    const query = jest.fn(async (sql: string) => {
      if (sql.includes("INSERT INTO shared_transaction_links"))
        return inserted ? [{ id: "new-link" }] : [];
      if (sql.includes("FROM shared_transaction_links")) {
        const row = reads.shift();
        return row ? [{ transactionId: "row", ...row }] : [];
      }
      if (sql.includes("FROM shared_allocations"))
        return sharedEntryFixture().allocations;
      if (sql.includes("FROM shared_entries")) return [sharedEntryFixture()];
      return transaction ? [{ id: "row", ...payment }] : [];
    });
    return { query } as unknown as EntityManager & { query: jest.Mock };
  };
  const inserts = (m: { query: jest.Mock }) =>
    m.query.mock.calls.filter(([sql]) => sql.includes("INSERT"));

  beforeEach(() =>
    jest.mocked(requireSharedGroup).mockResolvedValue(sharedGroupFixture()),
  );

  it("locks the reader's row, then writes only the link", async () => {
    const m = manager([null]);
    await expect(
      linkSharedTransaction(m, "owner", target, "row"),
    ).resolves.toEqual({ id: "new-link", ...target, transactionId: "row" });
    const writes = m.query.mock.calls
      .map(([sql]) => sql as string)
      .filter((sql) => /INSERT|UPDATE|DELETE/.test(sql));
    expect(writes).toHaveLength(1);
    expect(
      m.query.mock.calls.some(([sql]) => sql.includes("FOR KEY SHARE OF t")),
    ).toBe(true);
  });

  it("returns the link that is there for the same pair, and writes nothing for a missing row", async () => {
    const same = manager([{ id: "old", entryId: "entry", title: "Dinner" }]);
    await expect(
      linkSharedTransaction(same, "owner", target, "row"),
    ).resolves.toMatchObject({ id: "old" });
    const missing = manager([null], { transaction: false });
    await expect(
      linkSharedTransaction(missing, "owner", target, "row"),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect([...inserts(same), ...inserts(missing)]).toEqual([]);
  });

  it("tells the loser of a race which entry won, and to reload when the winner is gone again", async () => {
    const lost = manager(
      [null, { id: "won", entryId: "taxi", title: "Taxi" }],
      {
        inserted: false,
      },
    );
    const refused = linkSharedTransaction(lost, "owner", target, "row");
    await expect(refused).rejects.toBeInstanceOf(ConflictException);
    await expect(refused).rejects.toThrow('already linked to "Taxi"');
    await expect(
      linkSharedTransaction(
        manager([null, null], { inserted: false }),
        "owner",
        target,
        "row",
      ),
    ).rejects.toThrow("Reload it");
  });

  it("does not name an entry the reader can no longer open", async () => {
    await expect(
      linkSharedTransaction(
        manager([{ id: "old", entryId: "hidden", title: null }]),
        "owner",
        target,
        "row",
      ),
    ).rejects.toThrow("can no longer open");
  });

  it("finds no money of an owner who holds no seat in the group", async () => {
    jest
      .mocked(requireSharedGroup)
      .mockResolvedValue(sharedGroupFixture({ myParticipantId: null }));
    await expect(
      requireLinkEntry(manager([]), "owner", "group", "entry"),
    ).resolves.toMatchObject({ ownAmount: "0.0000", direction: 0 });
  });
});

describe("linkTransactionToEntry", () => {
  it("reads an entry the reader cannot see as not found, and writes nothing", async () => {
    const query = jest.fn().mockResolvedValue([]);
    await expect(
      linkTransactionToEntry(
        { query } as unknown as EntityManager,
        "owner",
        "entry",
        "row",
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe("carrying a link to a replacing row", () => {
  const held = {
    id: "link",
    groupId: "group",
    entryId: "entry",
    createdAt: "2026-03-10 10:00:00.123456+00",
  };

  it("holds the reader's own link, locked, and null when there is none", async () => {
    const query = jest.fn().mockResolvedValueOnce([held]).mockResolvedValue([]);
    const m = { query } as unknown as EntityManager;
    expect(await holdSharedLinkOf(m, "owner", "old")).toEqual(held);
    expect(await holdSharedLinkOf(m, "owner", "old")).toBeNull();
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("FOR UPDATE");
    expect(params).toEqual(["old", "owner"]);
  });

  it("writes the link back under its own id and moment", async () => {
    const query = jest.fn().mockResolvedValue([]);
    await carryHeldSharedLink(
      { query } as unknown as EntityManager,
      "owner",
      held,
      "new",
    );
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual([
      "new",
      "owner",
      "link",
      "group",
      "entry",
      held.createdAt,
    ]);
  });
});

describe("link reads", () => {
  it("asks nothing for an empty page or for somebody acting for the owner", async () => {
    const query = jest.fn().mockResolvedValue([]);
    const m = { query } as unknown as EntityManager;
    expect(await readRegisterLinks(m, "owner", [])).toEqual(new Map());
    expect(await readLinkedCounts(m, "owner", [])).toEqual(new Map());
    await requestContextStorage.run(
      { userId: "owner", realUserId: "delegate" },
      async () =>
        expect(await readRegisterLinks(m, "owner", ["row"])).toEqual(new Map()),
    );
    expect(query).not.toHaveBeenCalled();
    await requestContextStorage.run(
      { userId: "owner", realUserId: "owner" },
      () => readRegisterLinks(m, "owner", ["row"]),
    );
    expect(query).toHaveBeenCalledTimes(1);
  });
});
