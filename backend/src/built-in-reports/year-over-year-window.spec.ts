import { BadRequestException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { YearOverYearQueryDto } from "./dto/year-over-year-query.dto";
import { resolveYearOverYearWindow } from "./year-over-year-window";

describe("resolveYearOverYearWindow", () => {
  it("counts yearsToCompare back from the current year by default", () => {
    expect(resolveYearOverYearWindow({ yearsToCompare: "4" }, 2026)).toEqual({
      startYear: 2023,
      endYear: 2026,
    });
  });

  it("counts back from endYear, for a window the chevrons stepped back to", () => {
    expect(
      resolveYearOverYearWindow({ yearsToCompare: "2", endYear: 2020 }, 2026),
    ).toEqual({ startYear: 2019, endYear: 2020 });
  });

  it("holds yearsToCompare to 1-10 and reads anything unreadable as 2", () => {
    expect(resolveYearOverYearWindow({ yearsToCompare: "50" }, 2026)).toEqual({
      startYear: 2017,
      endYear: 2026,
    });
    expect(resolveYearOverYearWindow({ yearsToCompare: "0" }, 2026)).toEqual({
      startYear: 2025,
      endYear: 2026,
    });
    expect(resolveYearOverYearWindow({ yearsToCompare: "x" }, 2026)).toEqual({
      startYear: 2025,
      endYear: 2026,
    });
  });

  it("lets an explicit startYear win over the count (Custom)", () => {
    expect(
      resolveYearOverYearWindow(
        { yearsToCompare: "2", startYear: 2010, endYear: 2015 },
        2026,
      ),
    ).toEqual({ startYear: 2010, endYear: 2015 });
  });

  it("leaves the start open for All Time", () => {
    expect(
      resolveYearOverYearWindow({ allTime: true, startYear: 2010 }, 2026),
    ).toEqual({ startYear: null, endYear: 2026 });
  });

  it("refuses a start after the end", () => {
    expect(() =>
      resolveYearOverYearWindow({ startYear: 2025, endYear: 2024 }, 2026),
    ).toThrow(BadRequestException);
  });
});

describe("YearOverYearQueryDto", () => {
  const errorsOf = async (raw: Record<string, unknown>) =>
    (await validate(plainToInstance(YearOverYearQueryDto, raw))).map(
      (error) => error.property,
    );

  it("accepts the query the report sends", async () => {
    expect(
      await errorsOf({
        yearsToCompare: "3",
        endYear: "2025",
        allTime: "false",
      }),
    ).toEqual([]);
    expect(await errorsOf({ startYear: "2001", endYear: "2004" })).toEqual([]);
  });

  it("refuses a year outside 1900-2100 or not a whole number", async () => {
    expect(await errorsOf({ endYear: "1899" })).toEqual(["endYear"]);
    expect(await errorsOf({ startYear: "2101" })).toEqual(["startYear"]);
    expect(await errorsOf({ startYear: "2020.5" })).toEqual(["startYear"]);
    expect(await errorsOf({ endYear: ["2020", "2021"] })).toEqual(["endYear"]);
  });

  it("reads an empty year as absent, not as 0", async () => {
    expect(await errorsOf({ startYear: "", endYear: "" })).toEqual([]);
    const dto = plainToInstance(YearOverYearQueryDto, {
      startYear: "",
      endYear: "",
    });
    expect(dto.startYear).toBeUndefined();
    expect(resolveYearOverYearWindow(dto, 2026)).toEqual({
      startYear: 2025,
      endYear: 2026,
    });
  });

  it("keeps yearsToCompare lenient: a long number clamps, a repeated key reads its first", async () => {
    expect(await errorsOf({ yearsToCompare: "12345" })).toEqual([]);
    expect(
      resolveYearOverYearWindow(
        plainToInstance(YearOverYearQueryDto, { yearsToCompare: "12345" }),
        2026,
      ),
    ).toEqual({ startYear: 2017, endYear: 2026 });
    expect(await errorsOf({ yearsToCompare: ["2", "3"] })).toEqual([]);
    expect(
      plainToInstance(YearOverYearQueryDto, { yearsToCompare: ["2", "3"] })
        .yearsToCompare,
    ).toBe("2");
  });

  it("reads allTime as a boolean", () => {
    expect(
      plainToInstance(YearOverYearQueryDto, { allTime: "true" }).allTime,
    ).toBe(true);
    expect(
      plainToInstance(YearOverYearQueryDto, { allTime: "false" }).allTime,
    ).toBe(false);
  });
});
