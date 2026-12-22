import "reflect-metadata";
import { validate } from "class-validator";
import { plainToInstance } from "class-transformer";
import { CreateTransactionDto } from "./create-transaction.dto";
import { CreateTransferDto } from "./create-transfer.dto";
import { UpdateTransactionDto } from "./update-transaction.dto";

/** The errors on `exchangeRate` alone, whatever else the payload lacks. */
async function rateErrors(exchangeRate: unknown): Promise<string[]> {
  const dto = plainToInstance(CreateTransactionDto, { exchangeRate });
  const errors = await validate(dto);
  return errors
    .filter((e) => e.property === "exchangeRate")
    .flatMap((e) => Object.keys(e.constraints ?? {}));
}

describe("CreateTransactionDto exchangeRate", () => {
  it("accepts a coin pair's rate (CAD -> BTC)", async () => {
    expect(await rateErrors(0.0000073529)).toEqual([]);
  });

  it("accepts the smallest rate the column holds (ten places)", async () => {
    expect(await rateErrors(0.0000000001)).toEqual([]);
  });

  it("refuses zero", async () => {
    expect(await rateErrors(0)).toContain("min");
  });

  it("refuses a rate finer than the column's ten places", async () => {
    expect(await rateErrors(0.00000000001)).not.toEqual([]);
  });
});

describe("sharedEntryId", () => {
  const ENTRY = "33333333-3333-4333-8333-333333333333";
  /** What the API's global pipe says about the one field. */
  const errorsFor = async (dto: new () => object, sharedEntryId: unknown) =>
    (
      await validate(plainToInstance(dto, { sharedEntryId }), {
        whitelist: true,
        forbidNonWhitelisted: true,
      })
    )
      .filter((e) => e.property === "sharedEntryId")
      .flatMap((e) => Object.keys(e.constraints ?? {}));

  it("is an optional id on a create", async () => {
    expect(await errorsFor(CreateTransactionDto, ENTRY)).toEqual([]);
    expect(await errorsFor(CreateTransactionDto, undefined)).toEqual([]);
    expect(await errorsFor(CreateTransactionDto, "dinner")).toEqual(["isUuid"]);
  });

  it.each([
    ["an edit", UpdateTransactionDto],
    ["a transfer", CreateTransferDto],
  ])("is refused on %s", async (_label, dto) => {
    expect(await errorsFor(dto, ENTRY)).toEqual(["whitelistValidation"]);
  });
});
