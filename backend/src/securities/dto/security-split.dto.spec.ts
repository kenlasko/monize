import { validate } from "class-validator";
import { plainToInstance } from "class-transformer";
import { CreateSecuritySplitDto } from "./create-security-split.dto";
import { UpdateSecuritySplitDto } from "./update-security-split.dto";

const VALID = { splitDate: "2022-07-18", newShares: 3, oldShares: 2 };

async function failures(instance: object): Promise<string[]> {
  return (await validate(instance)).map((error) => error.property);
}

const create = (partial: Record<string, unknown> = {}) =>
  failures(plainToInstance(CreateSecuritySplitDto, { ...VALID, ...partial }));

describe("CreateSecuritySplitDto", () => {
  it("accepts a forward, a reverse and a fractional split", async () => {
    expect(await create()).toEqual([]);
    expect(await create({ newShares: 1, oldShares: 10 })).toEqual([]);
    expect(await create({ newShares: 1.05, oldShares: 1 })).toEqual([]);
  });

  it.each([0, -1, NaN, "3", null, undefined, 0.000000001, 1e12])(
    "refuses %s as a number of shares",
    async (value) => {
      expect(await create({ newShares: value })).toContain("newShares");
      expect(await create({ oldShares: value })).toContain("oldShares");
    },
  );

  it.each(["2022-02-30", "18/07/2022", "2022-07-18T00:00:00Z", "", undefined])(
    "refuses %s as a date",
    async (splitDate) => {
      expect(await create({ splitDate })).toContain("splitDate");
    },
  );
});

describe("UpdateSecuritySplitDto", () => {
  it("accepts one field and refuses what create refuses", async () => {
    const update = (value: object) =>
      failures(plainToInstance(UpdateSecuritySplitDto, value));

    expect(await update({ newShares: 4 })).toEqual([]);
    expect(await update({ newShares: 0 })).toEqual(["newShares"]);
    expect(await update({ splitDate: "2022-13-01" })).toEqual(["splitDate"]);
  });
});
