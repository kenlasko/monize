import { validate } from "class-validator";
import { plainToInstance } from "class-transformer";
import { CreateSecurityDto } from "./create-security.dto";
import { UpdateSecurityDto } from "./update-security.dto";

async function check(
  dto: typeof CreateSecurityDto | typeof UpdateSecurityDto,
  isin: unknown,
): Promise<{ value: unknown; failures: string[] }> {
  const instance = plainToInstance(dto as typeof CreateSecurityDto, {
    symbol: "AAPL",
    name: "Apple Inc.",
    currencyCode: "USD",
    ...(isin === undefined ? {} : { isin }),
  });
  const errors = await validate(instance);
  return { value: instance.isin, failures: errors.map((e) => e.property) };
}

describe.each([
  ["CreateSecurityDto", CreateSecurityDto],
  ["UpdateSecurityDto", UpdateSecurityDto],
])("%s: isin", (_name, dto) => {
  it("accepts lower case and printed spaces, in one spelling", async () => {
    expect(await check(dto, " us03 7833 1005 ")).toEqual({
      value: "US0378331005",
      failures: [],
    });
  });

  it.each([[""], ["   "], [null]])(
    "reads a blank (%p) as clearing the field",
    async (isin) => {
      expect(await check(dto, isin)).toEqual({ value: null, failures: [] });
    },
  );

  it("leaves an omitted ISIN absent, which is not the same as cleared", async () => {
    expect(await check(dto, undefined)).toEqual({
      value: undefined,
      failures: [],
    });
  });

  it.each([["US0378331006"], ["037833100"], [378331005], [["US0378331005"]]])(
    "rejects %p",
    async (isin) => {
      expect((await check(dto, isin)).failures).toEqual(["isin"]);
    },
  );
});
