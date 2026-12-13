import { manageTaxFormsSchema } from "./tax-form-tool-schema";
import { MAX_TAX_FORM_CREATE_LINES } from "../../tax-forms/tax-form-limits";

const issues = (input: unknown): string[] => {
  const result = manageTaxFormsSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((i) => i.message);
};

describe("manageTaxFormsSchema", () => {
  it("accepts a list with a search and no items", () => {
    expect(issues({ operation: "list", search: "T1" })).toEqual([]);
    expect(issues({ operation: "list" })).toEqual([]);
  });

  it("refuses items on a list and a search on a write", () => {
    expect(issues({ operation: "list", items: [{ form: "T1" }] })).toEqual([
      "list takes no items.",
    ]);
    expect(
      issues({ operation: "delete", search: "x", items: [{ form: "T1" }] }),
    ).toEqual(["search is used only with list."]);
  });

  it("needs items on a write", () => {
    expect(issues({ operation: "create" })).toEqual([
      "create needs 1-25 items.",
    ]);
  });

  it("accepts each operation on a form and on a line", () => {
    for (const input of [
      {
        operation: "create",
        items: [
          {
            form: "T1",
            description: "Federal",
            jurisdiction: "CA",
            lines: [{ name: "Medical", lineNumber: "33099" }],
          },
        ],
      },
      { operation: "update", items: [{ form: "T1", jurisdiction: "" }] },
      { operation: "delete", items: [{ form: "T1" }] },
      {
        operation: "create",
        items: [{ form: "T1", line: "Medical", lineNumber: "33099" }],
      },
      {
        operation: "update",
        items: [{ form: "T1", line: "33099", lineNumber: "" }],
      },
      { operation: "delete", items: [{ form: "T1", line: "33099" }] },
    ]) {
      expect(issues(input)).toEqual([]);
    }
  });

  it("refuses forms and lines in one call", () => {
    expect(
      issues({
        operation: "delete",
        items: [{ form: "T1" }, { form: "T1", line: "1" }],
      }),
    ).toHaveLength(1);
  });

  it("refuses a field the operation does not take", () => {
    expect(
      issues({ operation: "create", items: [{ form: "T1", newName: "T2" }] }),
    ).toEqual(["newName is used only with update."]);
    expect(
      issues({
        operation: "update",
        items: [{ form: "T1", newName: "T2", lines: [{ name: "A" }] }],
      }),
    ).toEqual(["lines is used only when creating a form."]);
    expect(
      issues({
        operation: "create",
        items: [{ form: "T1", line: "A", description: "x" }],
      }),
    ).toEqual([
      "description and jurisdiction belong to a form create or update.",
    ]);
    expect(
      issues({ operation: "create", items: [{ form: "T1", lineNumber: "1" }] }),
    ).toEqual(["lineNumber belongs to a line create or update (give line)."]);
    expect(
      issues({
        operation: "delete",
        items: [{ form: "T1", line: "A", lineNumber: "1" }],
      }),
    ).toEqual(["lineNumber belongs to a line create or update (give line)."]);
  });

  it("refuses an update naming no change", () => {
    expect(issues({ operation: "update", items: [{ form: "T1" }] })).toEqual([
      "Provide at least one change (newName, description or jurisdiction).",
    ]);
    expect(
      issues({ operation: "update", items: [{ form: "T1", line: "A" }] }),
    ).toEqual(["Provide at least one change (newName or lineNumber)."]);
  });

  it("bounds the lines a form create carries", () => {
    const lines = Array.from(
      { length: MAX_TAX_FORM_CREATE_LINES + 1 },
      (_, i) => ({
        name: `L${i}`,
      }),
    );
    expect(
      issues({ operation: "create", items: [{ form: "T1", lines }] }),
    ).toHaveLength(1);
  });
});
