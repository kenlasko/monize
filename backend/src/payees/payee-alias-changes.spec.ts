import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { EntityManager, FindOperator, QueryFailedError } from "typeorm";
import {
  applyAliasChanges,
  assertAliasAddable,
  resolveAliasChanges,
  storableAlias,
} from "./payee-alias-changes";

interface Row {
  id: string;
  payeeId: string;
  userId: string;
  alias: string;
  payee?: { name: string };
}

const userId = "user-1";
const biedronka = { id: "p-bied", name: "Biedronka" };

/**
 * An in-memory `payee_aliases` table behind the slice of EntityManager the
 * helpers use: find (by user, payee and id list), delete, create, and the
 * savepoint insert of `insertPayeeAliasIgnoringDuplicate`.
 */
function makeManager(initial: Row[], options: { failInsert?: boolean } = {}) {
  let rows = [...initial];
  const matches = (row: Row, where: Record<string, unknown>) =>
    Object.entries(where).every(([key, value]) =>
      value instanceof FindOperator
        ? (value.value as string[]).includes(row[key as keyof Row] as string)
        : row[key as keyof Row] === value,
    );
  const repo = {
    find: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
      rows.filter((r) => matches(r, where)),
    ),
    delete: jest.fn(async (where: Record<string, unknown>) => {
      rows = rows.filter((r) => !matches(r, where));
    }),
    create: jest.fn((data: Partial<Row>) => data),
  };
  const save = jest.fn(async (row: Row) => {
    if (options.failInsert) {
      throw new QueryFailedError("insert", undefined, {
        code: "23505",
      } as unknown as Error);
    }
    rows.push({ ...row, id: `new-${rows.length}` });
    return row;
  });
  const manager = {
    getRepository: () => repo,
    query: jest.fn().mockResolvedValue(undefined),
    save,
  } as unknown as EntityManager;
  return { manager, repo, rows: () => rows };
}

const held: Row[] = [
  {
    id: "a1",
    payeeId: "p-bied",
    userId,
    alias: "JMP S.A. BIEDRONKA 7495",
    payee: { name: "Biedronka" },
  },
  {
    id: "a2",
    payeeId: "p-ross",
    userId,
    alias: "ROSSMANN*",
    payee: { name: "Rossmann" },
  },
];

describe("storableAlias", () => {
  it("trims and strips markup characters, as a renamed payee's name is", () => {
    expect(storableAlias("  <ZABKA> 12 ")).toBe("ZABKA 12");
  });

  it("refuses an alias that is empty once trimmed", () => {
    expect(() => storableAlias("   ")).toThrow(BadRequestException);
  });
});

describe("assertAliasAddable", () => {
  const heldAliases = [{ id: "a2", alias: "ROSSMANN*", payeeName: "Rossmann" }];

  it("refuses a text equal to a held alias ignoring case as a duplicate", () => {
    expect(() => assertAliasAddable("rossmann*", heldAliases)).toThrow(
      /already assigned to payee "Rossmann"/,
    );
  });

  it("refuses a text a held pattern matches as an overlap", () => {
    expect(() => assertAliasAddable("ROSSMANN 09", heldAliases)).toThrow(
      /overlaps with existing alias "ROSSMANN\*"/,
    );
  });

  it("accepts a text no held alias touches", () => {
    expect(() => assertAliasAddable("ZABKA*", heldAliases)).not.toThrow();
  });
});

describe("resolveAliasChanges", () => {
  it("resolves the texts to add and the payee's own rows to remove", async () => {
    const { manager } = makeManager(held);

    await expect(
      resolveAliasChanges(manager, userId, biedronka, {
        addAliases: ["JMP S.A. BIEDRONKA*"],
        removeAliases: ["jmp s.a. biedronka 7495"],
      }),
    ).resolves.toEqual({
      add: ["JMP S.A. BIEDRONKA*"],
      remove: [{ id: "a1", alias: "JMP S.A. BIEDRONKA 7495" }],
    });
  });

  it("checks a new pattern against the aliases kept, so a removed one does not conflict", async () => {
    const { manager } = makeManager(held);

    // Without the removal the pattern overlaps the store-number alias.
    await expect(
      resolveAliasChanges(manager, userId, biedronka, {
        addAliases: ["JMP S.A. BIEDRONKA*"],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("refuses an alias held by another payee", async () => {
    const { manager } = makeManager(held);

    await expect(
      resolveAliasChanges(manager, userId, biedronka, {
        addAliases: ["ROSSMANN 11"],
      }),
    ).rejects.toThrow(/on payee "Rossmann"/);
  });

  it("refuses two aliases in one edit that overlap each other", async () => {
    const { manager } = makeManager([]);

    await expect(
      resolveAliasChanges(manager, userId, biedronka, {
        addAliases: ["BIEDRONKA*", "BIEDRONKA 7744"],
      }),
    ).rejects.toThrow(/on payee "Biedronka"/);
  });

  it("refuses an alias to remove the payee does not hold", async () => {
    const { manager } = makeManager(held);

    // ROSSMANN* exists, but on another payee.
    await expect(
      resolveAliasChanges(manager, userId, biedronka, {
        removeAliases: ["ROSSMANN*"],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it("refuses an alias named in both lists", async () => {
    const { manager } = makeManager(held);

    await expect(
      resolveAliasChanges(manager, userId, biedronka, {
        addAliases: ["ZABKA"],
        removeAliases: ["zabka"],
      }),
    ).rejects.toThrow(/both added and removed/);
  });

  it("reads nothing when the edit names no alias", async () => {
    const { manager, repo } = makeManager(held);

    await expect(
      resolveAliasChanges(manager, userId, biedronka, {}),
    ).resolves.toEqual({ add: [], remove: [] });
    expect(repo.find).not.toHaveBeenCalled();
  });
});

describe("applyAliasChanges", () => {
  it("removes the named rows of this payee, then adds the new texts", async () => {
    const { manager, rows } = makeManager(held);

    await applyAliasChanges(manager, userId, biedronka, {
      addAliases: ["JMP S.A. BIEDRONKA*"],
      removeAliasIds: ["a1"],
    });

    expect(rows().map((r) => [r.payeeId, r.alias])).toEqual([
      ["p-ross", "ROSSMANN*"],
      ["p-bied", "JMP S.A. BIEDRONKA*"],
    ]);
  });

  it("refuses a row to remove that is gone, before writing anything", async () => {
    const { manager, repo, rows } = makeManager(held);

    await expect(
      applyAliasChanges(manager, userId, biedronka, {
        addAliases: ["ZABKA"],
        removeAliasIds: ["a1", "a-gone"],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.delete).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(2);
  });

  it("does not remove another payee's alias by id", async () => {
    const { manager } = makeManager(held);

    await expect(
      applyAliasChanges(manager, userId, biedronka, {
        removeAliasIds: ["a2"],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it("refuses a text that conflicts with an alias added since the card was built", async () => {
    const { manager } = makeManager(held);

    await expect(
      applyAliasChanges(manager, userId, biedronka, {
        addAliases: ["ROSSMANN 09"],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("refuses a duplicate the unique index catches rather than dropping it", async () => {
    const { manager } = makeManager([], { failInsert: true });

    await expect(
      applyAliasChanges(manager, userId, biedronka, {
        addAliases: ["ZABKA"],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
