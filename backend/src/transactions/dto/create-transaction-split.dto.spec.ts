import "reflect-metadata";
import { validate } from "class-validator";
import { plainToInstance } from "class-transformer";
import {
  CreateTransactionSplitDto,
  InvestmentSplitDto,
} from "./create-transaction-split.dto";

/** The errors on `exchangeRate` alone, whatever else the payload lacks. */
async function rateErrors(exchangeRate: unknown): Promise<string[]> {
  const dto = plainToInstance(InvestmentSplitDto, { exchangeRate });
  const errors = await validate(dto);
  return errors
    .filter((e) => e.property === "exchangeRate")
    .flatMap((e) => Object.keys(e.constraints ?? {}));
}

describe("InvestmentSplitDto exchangeRate", () => {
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

describe("the investment line's fees, taxes and income category", () => {
  const errorsOf = async (cls: never, investment: Record<string, unknown>) =>
    validate(plainToInstance(cls, { amount: -10, investment }) as object, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });

  it("a split transaction's line accepts charge lines and an income category", async () => {
    const errors = await errorsOf(CreateTransactionSplitDto as never, {
      action: "DIVIDEND",
      price: 10,
      charges: [
        { kind: "TAX", amount: 1.5, categoryId: null, memo: "Withholding" },
      ],
      incomeCategoryId: "6f1f8c55-5f1a-4b5e-9a35-2d1c8f0b7e11",
    });
    expect(errors).toEqual([]);
  });

  it("refuses more than twenty lines, a negative amount and an unknown kind", async () => {
    const tooMany = await errorsOf(CreateTransactionSplitDto as never, {
      action: "BUY",
      charges: Array.from({ length: 21 }, () => ({ kind: "FEE", amount: 1 })),
    });
    expect(tooMany).not.toEqual([]);
    const negative = await errorsOf(CreateTransactionSplitDto as never, {
      action: "BUY",
      charges: [{ kind: "FEE", amount: -1 }],
    });
    expect(negative).not.toEqual([]);
    const unknownKind = await errorsOf(CreateTransactionSplitDto as never, {
      action: "BUY",
      charges: [{ kind: "LEVY", amount: 1 }],
    });
    expect(unknownKind).not.toEqual([]);
  });

  it("the shared payload a schedule stores takes neither yet", async () => {
    const errors = await validate(
      plainToInstance(InvestmentSplitDto, {
        action: "BUY",
        charges: [{ kind: "FEE", amount: 1 }],
        incomeCategoryId: "6f1f8c55-5f1a-4b5e-9a35-2d1c8f0b7e11",
      }),
      { whitelist: true, forbidNonWhitelisted: true },
    );
    expect(errors.map((e) => e.property).sort()).toEqual([
      "charges",
      "incomeCategoryId",
    ]);
  });
});
