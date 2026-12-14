import {
  hasAtMostTwoDecimals,
  manageCategoriesSchema,
} from "./category-tool-schema";

const parse = (operation: string, item: Record<string, unknown>) =>
  manageCategoriesSchema.safeParse({ operation, items: [item] });

describe("manageCategoriesSchema", () => {
  it("refuses a tax percentage with more than 2 decimals, as the DTO does", () => {
    const result = parse("update", {
      category: "Medical",
      taxPercentage: 33.333,
    });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain(
      "at most 2 decimals",
    );
  });

  it.each([33.33, 0.07, 100, 0.01, 12.5])(
    "accepts a tax percentage of %s",
    (taxPercentage) => {
      expect(
        parse("update", { category: "Medical", taxPercentage }).success,
      ).toBe(true);
    },
  );

  it("accepts null, which clears the percentage", () => {
    expect(
      parse("update", { category: "Medical", taxPercentage: null }).success,
    ).toBe(true);
  });

  it("refuses an added line's percentage without its treatment (#3047)", () => {
    for (const operation of ["create", "update"]) {
      expect(
        parse(operation, {
          category: "Medical",
          addTaxLines: [{ form: "T1", taxPercentage: 50 }],
        }).success,
      ).toBe(false);
      expect(
        parse(operation, {
          category: "Medical",
          addTaxLines: [
            { form: "T1", taxTreatment: "DEDUCTIBLE", taxPercentage: 50 },
          ],
        }).success,
      ).toBe(true);
    }
  });

  it("refuses a field a delete does not take", () => {
    expect(
      parse("delete", { category: "Medical", color: "#000000" }).success,
    ).toBe(false);
    expect(
      parse("delete", { category: "Medical", reassignTo: "Health" }).success,
    ).toBe(true);
  });

  it("refuses an update with no change and update-only fields on a create", () => {
    expect(parse("update", { category: "Medical" }).success).toBe(false);
    expect(parse("create", { category: "Rent", newName: "Home" }).success).toBe(
      false,
    );
    expect(
      parse("create", { category: "Rent", removeTaxLines: [{ form: "T1" }] })
        .success,
    ).toBe(false);
    expect(
      parse("update", { category: "Rent", reassignTo: "Home" }).success,
    ).toBe(false);
  });

  it("checks two decimals with a float tolerance", () => {
    expect(hasAtMostTwoDecimals(0.07)).toBe(true);
    expect(hasAtMostTwoDecimals(1.005)).toBe(false);
  });
});
