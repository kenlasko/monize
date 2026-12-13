import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { FilterConditionDto } from "./create-custom-report.dto";

const P1 = "11111111-1111-4111-8111-111111111111";

describe("FilterConditionDto exclude", () => {
  const errorsFor = async (plain: Record<string, unknown>) =>
    (await validate(plainToInstance(FilterConditionDto, plain))).map(
      (e) => e.property,
    );

  it("accepts exclude on a payee condition", async () => {
    expect(
      await errorsFor({ field: "payee", value: [P1], exclude: true }),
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

  it("refuses an excluded payee value that is not a payee id", async () => {
    expect(
      await errorsFor({ field: "payee", value: ["x"], exclude: true }),
    ).toEqual(["value"]);
  });

  it("accepts any UUID version as an excluded payee", async () => {
    expect(
      await errorsFor({
        field: "payee",
        value: ["6ba7b810-9dad-11d1-80b4-00c04fd430c8"],
        exclude: true,
      }),
    ).toEqual([]);
  });

  // A report saved before the check must still save when only its name changes.
  it("leaves an include condition's values as they were accepted before", async () => {
    expect(await errorsFor({ field: "payee", value: "x" })).toEqual([]);
    expect(await errorsFor({ field: "payee", value: [P1] })).toEqual([]);
  });

  it("refuses a non-boolean exclude", async () => {
    expect(
      await errorsFor({ field: "payee", value: [P1], exclude: "yes" }),
    ).toEqual(["exclude"]);
  });
});
