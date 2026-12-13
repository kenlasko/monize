import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { FilterConditionDto } from "./create-custom-report.dto";

describe("FilterConditionDto exclude", () => {
  const errorsFor = async (plain: Record<string, unknown>) =>
    (await validate(plainToInstance(FilterConditionDto, plain))).map(
      (e) => e.property,
    );

  it("accepts exclude on a payee condition", async () => {
    expect(
      await errorsFor({ field: "payee", value: ["p1"], exclude: true }),
    ).toEqual([]);
  });

  it("accepts a condition without exclude, or with exclude false", async () => {
    expect(await errorsFor({ field: "category", value: ["c1"] })).toEqual([]);
    expect(
      await errorsFor({ field: "account", value: ["a1"], exclude: false }),
    ).toEqual([]);
  });

  it("refuses exclude on any field but payee, rather than ignoring it", async () => {
    expect(
      await errorsFor({ field: "category", value: ["c1"], exclude: true }),
    ).toEqual(["exclude"]);
  });

  it("refuses a non-boolean exclude", async () => {
    expect(
      await errorsFor({ field: "payee", value: ["p1"], exclude: "yes" }),
    ).toEqual(["exclude"]);
  });
});
