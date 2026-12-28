import { FxAggregate } from "../common/fx-aggregate";
import { FxConversion } from "../common/fx-conversion";
import {
  categoryTypeOfOrUndefined,
  type CategoryType,
} from "../categories/category-type.util";
import type { Category } from "../categories/entities/category.entity";
import type { Transaction } from "../transactions/entities/transaction.entity";
import {
  DirectionFilter,
  MetricType,
  PivotField,
  ReportCategoryType,
  type PivotAxisConfig,
  type ReportConfig,
} from "./entities/custom-report.entity";
import type { NetLine } from "./report-net-cells";
import {
  createPivotAxis,
  type PivotAxis,
  type PivotAxisContext,
} from "./report-pivot-axes";
import type {
  PivotDrill,
  PivotHeader,
  PivotSpecialKey,
} from "./dto/pivot-result.dto";

/**
 * The Income and expenses field of a pivot table
 * (docs/specs/custom-report-pivot.md section 8): the category tree laid out
 * under Income and Expenses, closing on Net income, a transfer in neither
 * (INV-REPORT-003). With realized gains (section 10) the same net reads
 * "Operating result", and the gains, the losses and the Overall result follow.
 */

/** The category type a line's section is named by. */
export type PivotSection = CategoryType;

/** One posting line of the report, converted once. */
export interface PivotPosting {
  tx: Transaction;
  line: NetLine;
  value: FxConversion | null;
}

/** The section a posting line sits in, for one execution. */
export type SectionOf = (tx: Transaction, line: NetLine) => PivotSection;

const NET_KEY = "net";
const TOTAL_KEY = "total";
const GAINS_KEY = "gains";
const LOSSES_KEY = "losses";
const RESULT_KEY = "result";
const SECTION_SEPARATOR = "/";
const UNCATEGORIZED = "uncategorized";

const SECTION_HEADERS: Record<
  PivotSection,
  { label: string; special: PivotSpecialKey }
> = {
  income: { label: "Income", special: "income" },
  expense: { label: "Expenses", special: "expense" },
  transfer: { label: "Transfers", special: "transfers" },
};

const isTransferLine = (tx: Transaction, line: NetLine): boolean =>
  line.split ? line.split.transferAccountId != null : tx.isTransfer === true;

/** The id of the top of a category's tree, itself for one not in the map. */
function rootIdOf(
  categoryId: string,
  categoryMap: ReadonlyMap<string, Category>,
): string {
  const seen = new Set<string>([categoryId]);
  let id = categoryId;
  for (;;) {
    const parentId = categoryMap.get(id)?.parentId;
    // A parent out of the map ends the walk, as does a cycle a bad import left.
    if (!parentId || seen.has(parentId) || !categoryMap.has(parentId))
      return id;
    seen.add(parentId);
    id = parentId;
  }
}

/**
 * The section of every line (section 8.1 of the specification): a transfer leg
 * is a transfer whatever category it holds; a category follows the type at the
 * top of its tree, so a tree is never cut in two; and a line whose type is not
 * known (uncategorized) goes, the whole category together, by whether its
 * lines net above zero over the report, as the Monthly & Yearly Breakdown
 * places its uncategorized row.
 */
export function createSectionOf(
  postings: readonly PivotPosting[],
  categoryMap: ReadonlyMap<string, Category>,
): SectionOf {
  const rootIds = new Map<string, string>();
  const rootOf = (category: string): string => {
    let root = rootIds.get(category);
    if (root === undefined) {
      root = rootIdOf(category, categoryMap);
      rootIds.set(category, root);
    }
    return root;
  };
  const typeOf = (root: string): "income" | "expense" | undefined => {
    const type = categoryTypeOfOrUndefined(categoryMap.get(root));
    return type === "transfer" ? undefined : type;
  };

  const untyped = new Map<string, FxAggregate>();
  for (const { tx, line, value } of postings) {
    if (isTransferLine(tx, line)) continue;
    const root = rootOf(line.category);
    if (typeOf(root) !== undefined) continue;
    const net = untyped.get(root) ?? new FxAggregate();
    if (value !== null) net.addConverted(value);
    untyped.set(root, net);
  }

  return (tx, line) => {
    if (isTransferLine(tx, line)) return "transfer";
    const root = rootOf(line.category);
    return (
      typeOf(root) ??
      ((untyped.get(root)?.sign ?? 0) > 0 ? "income" : "expense")
    );
  };
}

/**
 * Whether a report's figures have a Net income (rule S4): a total over both
 * sides does. A count, an average and a transfer measure do not, nor does a
 * report that reads one direction or one category type, whose sum would be one
 * side under the name of both.
 */
export function hasNetIncome(config: ReportConfig): boolean {
  return (
    config.metric === MetricType.TOTAL_AMOUNT &&
    !config.transferMeasure &&
    config.direction === DirectionFilter.BOTH &&
    readsEveryCategoryType(config)
  );
}

/** A transfer measure reads its legs whatever the category type (`transfer-categories.md` section 8.2). */
const readsEveryCategoryType = (config: ReportConfig): boolean =>
  !!config.transferMeasure ||
  (config.categoryType ?? ReportCategoryType.ALL) === ReportCategoryType.ALL;

/** What an Income and expenses axis is besides its headers. */
export interface PivotStatement {
  /** The section header a key is under, itself for a section or Net income. */
  sectionKeyOf(key: string): string;
  /** Whether a key's figures are a cost, read as money out. Asked once every line is read. */
  isCost(key: string): boolean;
  /** The closing line's header, or `undefined` where it stays "Total". */
  totalHeader(): PivotHeader | undefined;
  /** Whether that Total sums costs alone, and so reads as one. */
  isTotalCost(): boolean;
  /**
   * The keys a sale of securities sits under: its gain or its loss, and the
   * Overall result. One whose gain is not known could be either, so it
   * withholds both.
   */
  saleKeysOf(gain: number | null): string[];
  /** Whether a line is drawn with nothing in it: no sale is a gain of zero. */
  isAlwaysShown(key: string): boolean;
}

export interface PivotStatementAxis extends PivotAxis {
  readonly statement: PivotStatement;
}

/**
 * The axis: three category axes, one per section, each key prefixed with its
 * section so a category a transfer leg also holds has a header in each.
 *
 * @param report the report's own configuration: whether it has a net at all
 *   ({@link hasNetIncome}) and whether it reads one category type.
 * @param withSales the table holds realized gains, which only a report with a
 *   net has.
 */
export function createIncomeExpenseAxis(
  config: PivotAxisConfig,
  ctx: PivotAxisContext,
  sectionOf: SectionOf,
  report: ReportConfig,
  withSales = false,
): PivotStatementAxis {
  const withNet = hasNetIncome(report);
  const realized = withNet && withSales;
  const categoryAxis = (transfers: boolean) =>
    createPivotAxis(
      { ...config, field: PivotField.CATEGORY },
      // A transfer with no category is "No category", never "Uncategorized".
      transfers ? { ...ctx, transferMeasure: true } : ctx,
    );
  const axes: Record<PivotSection, PivotAxis> = {
    income: categoryAxis(false),
    expense: categoryAxis(false),
    transfer: categoryAxis(true),
  };
  /** The categories each section's lines hold, for its drill-down. */
  const held: Record<PivotSection, Set<string>> = {
    income: new Set(),
    expense: new Set(),
    transfer: new Set(),
  };
  const has = (section: PivotSection) => held[section].size > 0;
  const costsAlone = () => has("expense") && !has("income") && !has("transfer");
  /**
   * Whether Expenses reads as a cost. Beside another section only Net income
   * says how the two combine: a total without one keeps the ledger's sign, so
   * its lines add up to the Total under them. An average adds up to nothing.
   */
  const expensesAreCosts = () =>
    withNet || report.metric !== MetricType.TOTAL_AMOUNT || costsAlone();
  const keyIn = (section: PivotSection, key: string) =>
    `${section}${SECTION_SEPARATOR}${key}`;
  const innerKey = (key: string) =>
    key.slice(key.indexOf(SECTION_SEPARATOR) + 1);
  const sectionKeyOf = (key: string) => key.split(SECTION_SEPARATOR)[0];

  function keysOf(tx: Transaction, line: NetLine): string[] {
    const section = sectionOf(tx, line);
    held[section].add(line.category);
    return [
      section,
      ...axes[section].keysOf(tx, line).map((key) => keyIn(section, key)),
      ...(section === "transfer"
        ? []
        : [NET_KEY, ...(realized ? [RESULT_KEY] : [])]),
    ];
  }

  /**
   * Whether the register's type filters list a side's lines exactly. A report
   * of one category type holds fewer. They read each category's own type, the
   * sections the type at the top of its tree, and an older subcategory may
   * still hold another than its parent.
   */
  function typesListExactly(sections: readonly PivotSection[]): boolean {
    if (!readsEveryCategoryType(report)) return false;
    if (sections.includes("transfer")) return true;
    const onSide = (id: string) => {
      const type = categoryTypeOfOrUndefined(ctx.categoryMap.get(id));
      return type !== undefined && sections.includes(type);
    };
    return [...ctx.categoryMap.keys()].every(
      (id) => onSide(id) === onSide(rootIdOf(id, ctx.categoryMap)),
    );
  }

  /** Absent, and the figure no link, where the register can list neither. */
  function drillOf(sections: readonly PivotSection[]): PivotDrill | undefined {
    const categories = [...new Set(sections.flatMap((s) => [...held[s]]))];
    const uncategorized = categories.includes(UNCATEGORIZED);
    const transfers = sections.includes("transfer");
    const byType = typesListExactly(sections);
    // The register has no filter for "a transfer with no category".
    const byCategory = !(uncategorized && transfers);
    if (!byType && !byCategory) return undefined;
    return {
      transfers,
      ...(byType
        ? {
            categoryTypes: [
              ...sections,
              ...(uncategorized && !transfers ? [UNCATEGORIZED] : []),
            ],
          }
        : {}),
      ...(byCategory ? { heldCategoryIds: categories } : {}),
    };
  }

  const netHeader = (key: string): PivotHeader => {
    const sides = (["income", "expense"] as const).filter(has);
    return {
      key,
      depth: 0,
      ...(realized
        ? { label: "Operating result", special: "operatingResult" }
        : { label: "Net income", special: "netIncome" }),
      drill: sides.length > 0 ? drillOf(sides) : undefined,
    };
  };

  /** No drill: a gain is no row of the register, so its figures are no link. */
  const overallResultHeader = (key: string): PivotHeader => ({
    key,
    label: "Overall result",
    depth: 0,
    special: "overallResult",
  });

  /** Between the two sides and the transfers, what the closing line does not say. */
  function resultHeaders(): PivotHeader[] {
    if (realized) {
      return [
        netHeader(NET_KEY),
        {
          key: GAINS_KEY,
          label: "Realized capital gains",
          depth: 0,
          special: "realizedGains",
        },
        {
          key: LOSSES_KEY,
          label: "Realized capital losses",
          depth: 0,
          special: "realizedLosses",
        },
        ...(has("transfer") ? [overallResultHeader(RESULT_KEY)] : []),
      ];
    }
    // With no transfer in the table the closing line is Net income itself.
    return withNet && has("transfer") && (has("income") || has("expense"))
      ? [netHeader(NET_KEY)]
      : [];
  }

  function totalHeader(): PivotHeader | undefined {
    if (!withNet) return undefined;
    if (has("transfer")) {
      return {
        key: TOTAL_KEY,
        label: "Overall total",
        depth: 0,
        special: "overallTotal",
        ...(realized ? {} : { drill: {} }),
      };
    }
    return realized ? overallResultHeader(TOTAL_KEY) : netHeader(TOTAL_KEY);
  }

  function sectionHeaders(
    section: PivotSection,
    compare: (a: PivotHeader, b: PivotHeader) => number,
  ): PivotHeader[] {
    if (!has(section)) return [];
    // The category of a transfer leg and of a purchase are two headers here.
    const keyed = (header: PivotHeader): PivotHeader => ({
      ...header,
      key: keyIn(section, header.key),
      ...(header.drill && {
        drill: { ...header.drill, transfers: section === "transfer" },
      }),
    });
    return [
      {
        key: section,
        depth: 0,
        subtotal: true,
        ...SECTION_HEADERS[section],
        drill: drillOf([section]),
      },
      ...axes[section]
        .headers((a, b) => compare(keyed(a), keyed(b)))
        .map((header) => ({ ...keyed(header), depth: header.depth + 1 })),
    ];
  }

  return {
    config,
    overlapping: false,
    keysOf,
    headers: (compare) => [
      ...sectionHeaders("income", compare),
      ...sectionHeaders("expense", compare),
      ...resultHeaders(),
      ...sectionHeaders("transfer", compare),
    ],
    sortKeyOf: (header) => {
      const section = sectionKeyOf(header.key) as PivotSection;
      return axes[section].sortKeyOf({ ...header, key: innerKey(header.key) });
    },
    statement: {
      sectionKeyOf,
      isCost: (key) => sectionKeyOf(key) === "expense" && expensesAreCosts(),
      isTotalCost: () => !withNet && costsAlone(),
      totalHeader,
      saleKeysOf: (gain) => [
        ...(gain === null || gain >= 0 ? [GAINS_KEY] : []),
        ...(gain === null || gain < 0 ? [LOSSES_KEY] : []),
        RESULT_KEY,
      ],
      isAlwaysShown: (key) =>
        realized && [NET_KEY, GAINS_KEY, LOSSES_KEY, RESULT_KEY].includes(key),
    },
  };
}
