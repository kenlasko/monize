import { ConflictException } from "@nestjs/common";
import { EntityManager, QueryFailedError } from "typeorm";
import {
  abbreviationsChanged,
  assertPayeeAbbreviationsFree,
  mapPayeeAbbreviationViolation,
  mergeAbbreviationLists,
  withLivePayeeAbbreviations,
} from "./payee-abbreviations.util";

const manager = (rowsPerQuery: unknown[][]) => {
  const query = jest.fn();
  for (const rows of rowsPerQuery) query.mockResolvedValueOnce(rows);
  query.mockResolvedValue([]);
  return { m: { query } as unknown as EntityManager, query };
};

describe("abbreviationsChanged", () => {
  it("treats a resent list as unchanged", () => {
    expect(abbreviationsChanged(["hd", "depot"], ["hd", "depot"])).toBe(false);
    expect(abbreviationsChanged(null, [])).toBe(false);
  });

  it("counts an added, removed, re-cased or reordered code as an edit", () => {
    expect(abbreviationsChanged(["hd"], ["hd", "depot"])).toBe(true);
    expect(abbreviationsChanged(["hd", "depot"], ["hd"])).toBe(true);
    expect(abbreviationsChanged(["hd"], ["HD"])).toBe(true);
    expect(abbreviationsChanged(["a", "b"], ["b", "a"])).toBe(true);
  });
});

describe("mergeAbbreviationLists", () => {
  it("keeps the target's own codes first and skips a repeat ignoring case", () => {
    expect(mergeAbbreviationLists(["hd"], ["HD", "depot"])).toEqual([
      "hd",
      "depot",
    ]);
  });

  it("cuts the result at ten", () => {
    const own = Array.from({ length: 8 }, (_, i) => `a${i}`);
    const incoming = Array.from({ length: 5 }, (_, i) => `b${i}`);
    const merged = mergeAbbreviationLists(own, incoming);
    expect(merged).toHaveLength(10);
    expect(merged.slice(0, 8)).toEqual(own);
  });
});

describe("assertPayeeAbbreviationsFree", () => {
  it("passes when nobody holds the codes", async () => {
    const { m } = manager([]);
    await expect(
      assertPayeeAbbreviationsFree(m, "u", ["hd"], "p1"),
    ).resolves.toBeUndefined();
  });

  it("refuses with the payee code and the holder's name", async () => {
    const { m } = manager([[{ name: "Home Depot", abbreviation: "hd" }]]);
    const error = await assertPayeeAbbreviationsFree(m, "u", ["HD"]).catch(
      (e) => e,
    );
    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toEqual({
      message: expect.stringContaining("Home Depot"),
      errorCode: "PAYEE_ABBREVIATION_TAKEN",
    });
  });
});

describe("mapPayeeAbbreviationViolation", () => {
  it("answers the trigger's refusal with the 409", async () => {
    const trigger = new QueryFailedError(
      "UPDATE",
      [],
      Object.assign(new Error("x"), {
        code: "23505",
        constraint: "abbreviation_namespace",
      }),
    );
    await expect(
      mapPayeeAbbreviationViolation(() => Promise.reject(trigger)),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("passes any other failure and any result through", async () => {
    const other = new Error("boom");
    await expect(
      mapPayeeAbbreviationViolation(() => Promise.reject(other)),
    ).rejects.toBe(other);
    await expect(
      mapPayeeAbbreviationViolation(() => Promise.resolve(7)),
    ).resolves.toBe(7);
  });
});

describe("withLivePayeeAbbreviations", () => {
  it("drops a code someone else holds now and keeps the rest", async () => {
    const { m, query } = manager([[{ name: "Gas Bar", abbreviation: "hd" }]]);
    const live = await withLivePayeeAbbreviations(m, "u", "p1", {
      name: "Home Depot",
      abbreviations: ["hd", "depot"],
    });
    expect(live).toEqual({ name: "Home Depot", abbreviations: ["depot"] });
    expect(query.mock.calls[0][1]).toEqual(["u", ["hd"], "p1"]);
  });

  it("leaves a snapshot without abbreviations alone", async () => {
    const { m, query } = manager([]);
    const snapshot = { name: "Home Depot" };
    await expect(
      withLivePayeeAbbreviations(m, "u", "p1", snapshot),
    ).resolves.toBe(snapshot);
    await expect(
      withLivePayeeAbbreviations(m, "u", "p1", null),
    ).resolves.toBeNull();
    expect(query).not.toHaveBeenCalled();
  });
});
