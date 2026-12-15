import { filterGroupsNarrow } from "./reports.service";

const P1 = "11111111-1111-4111-8111-111111111111";

describe("filterGroupsNarrow", () => {
  it("is false with no groups or only empty groups", () => {
    expect(filterGroupsNarrow(undefined)).toBe(false);
    expect(filterGroupsNarrow([])).toBe(false);
    expect(filterGroupsNarrow([{ conditions: [] }])).toBe(false);
  });

  it("is false when a group's only condition is 'All payees'", () => {
    expect(
      filterGroupsNarrow([
        { conditions: [{ field: "payee", value: [], exclude: true }] },
      ]),
    ).toBe(false);
  });

  it("is false when 'All payees' is ORed with another condition", () => {
    expect(
      filterGroupsNarrow([
        {
          conditions: [
            { field: "account", value: [P1] },
            { field: "payee", value: [""], exclude: true },
          ],
        },
      ]),
    ).toBe(false);
  });

  it("is true when payees are hidden", () => {
    expect(
      filterGroupsNarrow([
        { conditions: [{ field: "payee", value: [P1], exclude: true }] },
      ]),
    ).toBe(true);
  });

  it("is true for an include condition", () => {
    expect(
      filterGroupsNarrow([{ conditions: [{ field: "payee", value: [P1] }] }]),
    ).toBe(true);
  });

  it("ignores a tag pattern with no finished rule, but not a finished one", () => {
    const pattern = (term: string) => ({
      field: "tagPattern" as const,
      value: "",
      tagRules: [{ part: "name" as const, op: "contains" as const, term }],
    });
    expect(filterGroupsNarrow([{ conditions: [pattern(" ")] }])).toBe(false);
    expect(filterGroupsNarrow([{ conditions: [pattern("trip")] }])).toBe(true);
    expect(
      filterGroupsNarrow([
        { conditions: [pattern(""), { field: "account", value: [P1] }] },
      ]),
    ).toBe(true);
  });
});
