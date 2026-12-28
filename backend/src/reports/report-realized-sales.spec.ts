import {
  DirectionFilter,
  MetricType,
  PivotField,
  ReportCategoryType,
  TransferMeasure,
  type FilterCondition,
  type PivotConfig,
  type ReportConfig,
  type ReportFilters,
} from "./entities/custom-report.entity";
import { realizedSaleScope } from "./report-realized-sales";

const layout: PivotConfig = {
  rows: { field: PivotField.INCOME_EXPENSE },
  columns: { field: PivotField.MONTH },
  includeRealizedGains: true,
};
const config: ReportConfig = {
  metric: MetricType.TOTAL_AMOUNT,
  direction: DirectionFilter.BOTH,
  includeTransfers: false,
};
const scope = (
  filters: ReportFilters = {},
  pivot: Partial<PivotConfig> = {},
  overrides: Partial<ReportConfig> = {},
  byGroup = false,
) =>
  realizedSaleScope(
    { ...layout, ...pivot },
    { ...config, ...overrides },
    filters,
    byGroup,
  );
const groups = (...conditions: FilterCondition[][]): ReportFilters => ({
  filterGroups: conditions.map((c) => ({ conditions: c })),
});
const account = (value: string | string[]): FilterCondition => ({
  field: "account",
  value,
});

describe("realizedSaleScope", () => {
  it("reads every account of a report with no filter", () => {
    expect(scope()).toEqual({ leftOut: [] });
  });

  it("is absent where the report does not ask, or has no Net income", () => {
    expect(scope({}, { includeRealizedGains: false })).toBeUndefined();
    expect(scope({}, { rows: { field: PivotField.CATEGORY } })).toBeUndefined();
    for (const overrides of [
      { metric: MetricType.COUNT },
      { metric: MetricType.AVERAGE },
      { direction: DirectionFilter.INCOMING },
      { categoryType: ReportCategoryType.EXPENSE },
      { transferMeasure: TransferMeasure.NET },
    ]) {
      expect(scope({}, {}, overrides)).toBeUndefined();
    }
  });

  it.each([
    PivotField.YEAR,
    PivotField.QUARTER,
    PivotField.MONTH,
    PivotField.WEEK,
    PivotField.ACCOUNT,
    PivotField.ACCOUNT_TYPE,
  ])("places a sale on a %s axis", (field) => {
    expect(scope({}, { columns: { field } })?.leftOut).toEqual([]);
  });

  it.each([
    PivotField.CATEGORY_GROUP,
    PivotField.PAYEE,
    PivotField.TAG,
    PivotField.TAG_KEY,
  ])("leaves sales out beside a %s axis", (field) => {
    expect(scope({}, { columns: { field } })?.leftOut).toEqual(["axis"]);
  });

  it("narrows by the accounts filter groups name, each group an AND", () => {
    expect(scope(groups([account("a"), account(["b"])]))?.accountIds).toEqual([
      "a",
      "b",
    ]);
    expect(
      scope(groups([account(["a", "b"])], [account("b")]))?.accountIds,
    ).toEqual(["b"]);
    // No account is in both: no sale, never every one.
    expect(scope(groups([account("a")], [account("b")]))?.accountIds).toEqual(
      [],
    );
  });

  it.each<[string, FilterCondition]>([
    ["category", { field: "category", value: ["c"] }],
    ["payee", { field: "payee", value: ["p"] }],
    ["excluded payee", { field: "payee", value: ["p"], exclude: true }],
    ["tag", { field: "tag", value: ["t"] }],
    ["text", { field: "text", value: "rent" }],
    [
      "tag pattern",
      {
        field: "tagPattern",
        value: "",
        tagRules: [{ part: "name", op: "contains", term: "trip" }],
      },
    ],
  ])("leaves sales out under a %s filter", (_name, condition) => {
    expect(scope(groups([account("a")], [condition]))?.leftOut).toEqual([
      "filter",
    ]);
    // ORed with an account it still asks for rows a sale cannot be.
    expect(scope(groups([account("a"), condition]))?.leftOut).toEqual([
      "filter",
    ]);
  });

  it("ignores a condition that filters nothing", () => {
    expect(
      scope(
        groups(
          [{ field: "text", value: " " }],
          [{ field: "tagPattern", value: "", tagRules: [] }],
          [account("a"), { field: "payee", value: [], exclude: true }],
          [],
        ),
      ),
    ).toEqual({ leftOut: [] });
  });

  it("reads the older flat filters where there are no groups", () => {
    expect(scope({ accountIds: ["a"] })).toEqual({
      leftOut: [],
      accountIds: ["a"],
    });
    for (const filters of [
      { categoryIds: ["c"] },
      { payeeIds: ["p"] },
      { searchText: "rent" },
    ]) {
      expect(scope(filters)?.leftOut).toEqual(["filter"]);
    }
    // Groups replace them, as they do for the ledger.
    expect(
      scope({ ...groups([account("b")]), accountIds: ["a"] })?.accountIds,
    ).toEqual(["b"]);
  });

  it("names both reasons, a category group filter among them", () => {
    expect(
      scope({}, { columns: { field: PivotField.PAYEE } }, {}, true)?.leftOut,
    ).toEqual(["filter", "axis"]);
  });
});
