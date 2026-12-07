import { BadRequestException } from "@nestjs/common";
import { statedSplitTransferCounterpart } from "./split-transfer-stated-amount";

const places = new Map([
  ["CAD", 2],
  ["USD", 2],
  ["JPY", 0],
]);
const stated = (
  amount: number,
  from: string,
  to: string,
  received?: number | null,
) => statedSplitTransferCounterpart(amount, from, to, received, places);

describe("statedSplitTransferCounterpart (INV-SPLITFX-001)", () => {
  it("credits the stated amount at its implied rate, signed opposite to the line", () => {
    expect(stated(-40, "CAD", "USD", 28.75)).toEqual({
      amount: 28.75,
      exchangeRate: 0.71875,
    });
    expect(stated(40, "CAD", "USD", 29.2)).toEqual({
      amount: -29.2,
      exchangeRate: 0.73,
    });
  });

  it("answers null across currencies with nothing stated, so the caller converts at the market rate", () => {
    expect(stated(-40, "CAD", "USD")).toBeNull();
    expect(stated(-40, "CAD", "USD", null)).toBeNull();
  });

  it("leaves zero on both sides to the market path", () => {
    expect(stated(0, "CAD", "USD", 0)).toBeNull();
  });

  it("moves the same amount between two accounts in one currency", () => {
    expect(stated(-40, "CAD", "CAD")).toEqual({ amount: 40, exchangeRate: 1 });
    expect(stated(-40, "CAD", "CAD", 40)).toEqual({
      amount: 40,
      exchangeRate: 1,
    });
  });

  it("refuses a same-currency figure that differs from the line", () => {
    expect(() => stated(-40, "CAD", "CAD", 39)).toThrow(BadRequestException);
  });

  it("refuses zero on one side only", () => {
    expect(() => stated(-40, "CAD", "USD", 0)).toThrow(BadRequestException);
    expect(() => stated(0, "CAD", "USD", 5)).toThrow(BadRequestException);
  });

  it("refuses a figure finer than the target currency", () => {
    expect(() => stated(-40, "CAD", "JPY", 4335.123456)).toThrow(
      BadRequestException,
    );
  });
});
