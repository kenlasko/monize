import "reflect-metadata";
import { validate } from "class-validator";
import { plainToInstance } from "class-transformer";
import { UnsplitCashLegDto } from "./unsplit-cash-leg.dto";

const errorsFor = (data: unknown) =>
  validate(plainToInstance(UnsplitCashLegDto, data));

describe("UnsplitCashLegDto", () => {
  it("accepts the revision a preview answers", async () => {
    expect(
      await errorsFor({ expectedRevision: "2026-12-07T14:03:12.749123" }),
    ).toHaveLength(0);
  });

  it("accepts null, the preview's answer for a row with no updated_at", async () => {
    expect(await errorsFor({ expectedRevision: null })).toHaveLength(0);
  });

  it("requires the revision, so a commit is never unchecked against its preview", async () => {
    const errors = await errorsFor({});
    expect(errors.map((e) => e.property)).toEqual(["expectedRevision"]);
  });

  it.each([
    ["a date without microseconds", "2026-12-07T14:03:12"],
    ["free text", "latest"],
    ["a number", 1],
    ["an over-long string", `2026-12-07T14:03:12.749123${"9".repeat(40)}`],
  ])("rejects %s", async (_label, expectedRevision) => {
    const errors = await errorsFor({ expectedRevision });
    expect(errors.map((e) => e.property)).toEqual(["expectedRevision"]);
  });
});
