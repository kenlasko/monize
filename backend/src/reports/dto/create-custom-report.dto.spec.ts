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

  it("refuses a payee value that is not a payee id, in either mode", async () => {
    expect(
      await errorsFor({ field: "payee", value: ["x"], exclude: true }),
    ).toEqual(["value"]);
    expect(await errorsFor({ field: "payee", value: "x" })).toEqual(["value"]);
    expect(
      await errorsFor({
        field: "payee",
        value: ["11111111-1111-4111-8111-111111111111"],
      }),
    ).toEqual([]);
  });

  it("refuses a non-boolean exclude", async () => {
    expect(
      await errorsFor({ field: "payee", value: [P1], exclude: "yes" }),
    ).toEqual(["exclude"]);
  });
});
