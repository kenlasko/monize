import { ArgumentMetadata } from "@nestjs/common";
import { createGlobalValidationPipe } from "../../common/pipes/global-validation.pipe";
import { CreateSecurityDto } from "../../securities/dto/create-security.dto";
import { UpdateSecurityDto } from "../../securities/dto/update-security.dto";

/** The `termDeposit` object as the real request pipeline reads it. */
describe("termDeposit on a security request", () => {
  const pipe = createGlobalValidationPipe();
  const update = (termDeposit: unknown) =>
    pipe.transform({ termDeposit }, {
      type: "body",
      metatype: UpdateSecurityDto,
    } as ArgumentMetadata);

  it("accepts it absent, null, empty and on a create", async () => {
    expect((await update(undefined)).termDeposit).toBeUndefined();
    expect((await update(null)).termDeposit).toBeNull();
    expect((await update({})).termDeposit).toEqual({});
    const created = await pipe.transform(
      {
        symbol: "GIC-1",
        name: "Sample GIC",
        currencyCode: "CAD",
        securityType: "GIC",
        termDeposit: { maturityDate: "2026-09-24" },
      },
      { type: "body", metatype: CreateSecurityDto } as ArgumentMetadata,
    );
    expect(created.termDeposit.maturityDate).toBe("2026-09-24");
  });

  it("accepts every term blank or null, as a form left empty sends them", async () => {
    for (const blank of ["", null]) {
      await expect(
        update({
          previousId: blank,
          contractNumber: blank,
          annualRate: blank,
          issueDate: blank,
          maturityDate: blank,
          paymentFrequency: blank,
          paymentDay: blank,
          compounding: blank,
          dayCount: blank,
        }),
      ).resolves.toBeDefined();
    }
  });

  it.each([
    ["a list", []],
    ["text", "GIC"],
    ["a rate below zero", { annualRate: -0.01 }],
    ["a rate above the column", { annualRate: 1000.01 }],
    ["a rate finer than the column", { annualRate: 3.12345 }],
    ["a day that does not exist", { maturityDate: "2026-02-30" }],
    ["an unknown frequency", { paymentFrequency: "WEEKLY" }],
    ["an unknown payment day", { paymentDay: "FIRST" }],
    ["an unknown compounding", { compounding: "DAILY" }],
    ["an unknown day count", { dayCount: "ACTUAL_364" }],
    ["a predecessor that is no id", { previousId: "GIC-1" }],
    ["a contract number too long", { contractNumber: "9".repeat(101) }],
    ["a principal, which only an account's deposit has", { principal: 100 }],
    ["a closing day, likewise", { closedOn: "2026-09-24" }],
  ])("refuses %s", async (_what, termDeposit) => {
    await expect(update(termDeposit)).rejects.toThrow();
  });
});
