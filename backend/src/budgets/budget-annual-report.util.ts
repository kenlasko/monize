import { FxAggregate } from "../common/fx-aggregate";
import { exactAggregate } from "./budget-spending.util";

/**
 * The annual Budget vs Actual report's arithmetic
 * (docs/specs/budget-monthly-plan.md section 6): a figure is folded from its
 * parts as aggregates and read once at the report's places, a part with an
 * unknown actual leaves every figure over it unknown, and the tree puts each
 * category line under its parent category's row.
 */

/** One month (or a sum of months) of one or more lines, before rounding. */
export interface AnnualFigure {
  budgeted: FxAggregate;
  actual: FxAggregate;
  /** Every part's actual converted; `false` makes the actual unknown. */
  complete: boolean;
  missingRatePairs: ReadonlySet<string>;
  /**
   * Every part's plan known; `false` when an income-linked plan derives from
   * income with a row that had no rate, which withholds the variance and
   * leaves the actual as it is.
   */
  budgetedComplete: boolean;
  budgetedMissingRatePairs: ReadonlySet<string>;
}

/** A figure as the reader receives it. */
export interface AnnualCell {
  budgeted: number;
  /** `null` while a part had a row with no rate; `knownActual` is then partial. */
  actual: number | null;
  knownActual: number;
  /** Actual less budgeted; `null` while the actual is unknown. */
  variance: number | null;
  /** The pairs with no rate behind an unknown actual; absent while known. */
  missingRatePairs?: string[];
  /** `false` while the plan derives from income with no rate; absent while known. */
  budgetedComplete?: false;
  /** The pairs behind an unknown plan; with `budgetedComplete` only. */
  budgetedMissingRatePairs?: string[];
}

/** `uncategorized` is the forecast's only (docs/specs/rolling-annual-forecast.md). */
export type AnnualRowKind =
  "line" | "group" | "outsideTransferIncome" | "uncategorized";

/** A row of a section: a budget line, a category group, or income no line carries. */
export interface AnnualRow {
  key: string;
  kind: AnnualRowKind;
  budgetCategoryId: string | null;
  categoryId: string | null;
  /** The category's or the account's own name; the client names the rest. */
  name: string;
  isFloat?: true;
  isTransfer?: true;
  transferAccountId?: string | null;
  /** A parent category's own line, listed first under its group row. */
  ownLineOfGroup?: true;
  /** The line counts its subcategories no closer line covers. */
  includeSubcategories?: true;
  months: AnnualCell[];
  total: AnnualCell;
  /** `null` when the year has no month up to today (a future year). */
  ytd: AnnualCell | null;
  children: AnnualRow[];
}

export interface AnnualSection {
  rows: AnnualRow[];
  months: AnnualCell[];
  total: AnnualCell;
  ytd: AnnualCell | null;
}

/** A line's own twelve months, as the service reads them. */
export interface AnnualLineInput {
  budgetCategoryId: string;
  categoryId: string | null;
  name: string;
  isIncome: boolean;
  isFloat: boolean;
  isTransfer: boolean;
  transferAccountId: string | null;
  includeSubcategories: boolean;
  months: AnnualFigure[];
}

/** A category of the reader's tree, for the rows above a line. */
export interface AnnualCategoryNode {
  id: string;
  name: string;
  parentId: string | null;
}

export function emptyFigure(): AnnualFigure {
  return {
    budgeted: new FxAggregate(),
    actual: new FxAggregate(),
    complete: true,
    missingRatePairs: new Set(),
    budgetedComplete: true,
    budgetedMissingRatePairs: new Set(),
  };
}

/**
 * `budgeted` planned and `actual` happened; `missing` the pairs behind an
 * unknown actual and `budgetedMissing` those behind an unknown plan, `null`
 * while each is known.
 */
export function figureOf(
  budgeted: number,
  actual: FxAggregate,
  missing: readonly string[] | null,
  budgetedMissing: readonly string[] | null = null,
): AnnualFigure {
  return {
    budgeted: exactAggregate(budgeted),
    actual,
    complete: missing === null,
    missingRatePairs: new Set(missing ?? []),
    budgetedComplete: budgetedMissing === null,
    budgetedMissingRatePairs: new Set(budgetedMissing ?? []),
  };
}

/** The parts folded into one figure, each part's exact sum carried. */
export function sumFigures(parts: Iterable<AnnualFigure>): AnnualFigure {
  const budgeted = new FxAggregate();
  const actual = new FxAggregate();
  let complete = true;
  let budgetedComplete = true;
  const pairs = new Set<string>();
  const budgetedPairs = new Set<string>();
  for (const part of parts) {
    budgeted.merge(part.budgeted);
    actual.merge(part.actual);
    complete &&= part.complete;
    budgetedComplete &&= part.budgetedComplete;
    for (const pair of part.missingRatePairs) pairs.add(pair);
    for (const pair of part.budgetedMissingRatePairs) budgetedPairs.add(pair);
  }
  return {
    budgeted,
    actual,
    complete,
    missingRatePairs: pairs,
    budgetedComplete,
    budgetedMissingRatePairs: budgetedPairs,
  };
}

/** The figure with its sign turned, budget and actual alike. */
export function negateFigure(figure: AnnualFigure): AnnualFigure {
  const budgeted = new FxAggregate();
  budgeted.mergeNegated(figure.budgeted);
  const actual = new FxAggregate();
  actual.mergeNegated(figure.actual);
  return { ...figure, budgeted, actual };
}

/** `minuend` less `subtrahend`, budget and actual alike (the net cash flow). */
export function differenceOfFigures(
  minuend: AnnualFigure,
  subtrahend: AnnualFigure,
): AnnualFigure {
  return {
    budgeted: FxAggregate.difference(minuend.budgeted, subtrahend.budgeted),
    actual: FxAggregate.difference(minuend.actual, subtrahend.actual),
    complete: minuend.complete && subtrahend.complete,
    missingRatePairs: new Set([
      ...minuend.missingRatePairs,
      ...subtrahend.missingRatePairs,
    ]),
    budgetedComplete: minuend.budgetedComplete && subtrahend.budgetedComplete,
    budgetedMissingRatePairs: new Set([
      ...minuend.budgetedMissingRatePairs,
      ...subtrahend.budgetedMissingRatePairs,
    ]),
  };
}

/**
 * A figure read once at `places`. An unknown actual is `null` beside its
 * known part; an unknown plan keeps its known part flagged; either withholds
 * the variance.
 */
export function cellOf(figure: AnnualFigure, places: number): AnnualCell {
  const knownActual = figure.actual.knownSubtotalAt(places);
  const budgeted = figure.budgeted.knownSubtotalAt(places);
  const planFlags = figure.budgetedComplete
    ? {}
    : {
        budgetedComplete: false as const,
        budgetedMissingRatePairs: [...figure.budgetedMissingRatePairs].sort(),
      };
  return {
    budgeted,
    actual: figure.complete ? knownActual : null,
    knownActual,
    variance:
      figure.complete && figure.budgetedComplete
        ? FxAggregate.difference(
            figure.actual,
            figure.budgeted,
          ).knownSubtotalAt(places)
        : null,
    ...(figure.complete
      ? {}
      : { missingRatePairs: [...figure.missingRatePairs].sort() }),
    ...planFlags,
  };
}

/**
 * The index of the last month the year-to-date figures cover: December for
 * a past year, `today`'s month for the current one, `null` for a future year.
 */
export function ytdLastIndex(year: number, today: string): number | null {
  const [thisYear, thisMonth] = today.split("-").map(Number);
  if (year < thisYear) return 11;
  if (year > thisYear) return null;
  return thisMonth - 1;
}

/** Twelve months of figures read as cells, with the year and the year to date. */
interface Figures {
  months: AnnualFigure[];
}

export function cellsOf(
  figures: Figures,
  places: number,
  ytdIndex: number | null,
): Pick<AnnualRow, "months" | "total" | "ytd"> {
  return {
    months: figures.months.map((f) => cellOf(f, places)),
    total: cellOf(sumFigures(figures.months), places),
    ytd:
      ytdIndex === null
        ? null
        : cellOf(sumFigures(figures.months.slice(0, ytdIndex + 1)), places),
  };
}

/** Each month of several rows' figures folded. */
function sumMonthly(rows: readonly Figures[]): AnnualFigure[] {
  return Array.from({ length: 12 }, (_, i) =>
    sumFigures(rows.map((row) => row.months[i])),
  );
}

interface TreeNode {
  category: AnnualCategoryNode;
  line: AnnualLineInput | null;
  children: TreeNode[];
}

interface BuiltRow {
  row: AnnualRow;
  figures: Figures;
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name);

/**
 * One section's rows: each category line under the rows of its ancestors (a
 * group row's figures the sum of its children's, its own line first among
 * them), then the transfer lines and the float, then `extraRows` (income no
 * line carries). A row counts on one line (INV-BUDGET-004), so no figure is
 * added twice.
 */
export function buildAnnualSection(
  lines: readonly AnnualLineInput[],
  categories: ReadonlyMap<string, AnnualCategoryNode>,
  places: number,
  ytdIndex: number | null,
  extraRows: readonly {
    key: string;
    kind: AnnualRowKind;
    name: string;
    months: AnnualFigure[];
  }[] = [],
): AnnualSection {
  const nodes = new Map<string, TreeNode>();
  const roots: TreeNode[] = [];
  const nodeOf = (id: string): TreeNode | null => {
    const existing = nodes.get(id);
    if (existing) return existing;
    const category = categories.get(id);
    if (!category) return null;
    const node: TreeNode = { category, line: null, children: [] };
    nodes.set(id, node);
    const parent =
      category.parentId !== null && category.parentId !== id
        ? nodeOf(category.parentId)
        : null;
    if (parent) parent.children.push(node);
    else roots.push(node);
    return node;
  };

  const otherLines: AnnualLineInput[] = [];
  for (const line of lines) {
    const node =
      line.categoryId !== null && !line.isTransfer && !line.isFloat
        ? nodeOf(line.categoryId)
        : null;
    if (node && node.line === null) node.line = line;
    else otherLines.push(line);
  }

  const lineRow = (
    line: AnnualLineInput,
    ownLineOfGroup: boolean,
  ): BuiltRow => {
    const figures = { months: line.months };
    return {
      figures,
      row: {
        key: line.budgetCategoryId,
        kind: "line",
        budgetCategoryId: line.budgetCategoryId,
        categoryId: line.categoryId,
        name: line.name,
        ...(line.isFloat ? { isFloat: true as const } : {}),
        ...(line.isTransfer
          ? {
              isTransfer: true as const,
              transferAccountId: line.transferAccountId,
            }
          : {}),
        ...(ownLineOfGroup ? { ownLineOfGroup: true as const } : {}),
        ...(line.includeSubcategories
          ? { includeSubcategories: true as const }
          : {}),
        ...cellsOf(figures, places, ytdIndex),
        children: [],
      },
    };
  };

  // A node with no line below it is never built: it was only created on a
  // line's way up, so every node has one.
  const nodeRow = (node: TreeNode): BuiltRow => {
    if (node.children.length === 0) return lineRow(node.line!, false);
    const children = [
      ...(node.line ? [lineRow(node.line, true)] : []),
      ...[...node.children]
        .sort((a, b) => byName(a.category, b.category))
        .map(nodeRow),
    ];
    const figures = { months: sumMonthly(children.map((c) => c.figures)) };
    return {
      figures,
      row: {
        key: `category:${node.category.id}`,
        kind: "group",
        budgetCategoryId: node.line?.budgetCategoryId ?? null,
        categoryId: node.category.id,
        name: node.category.name,
        ...cellsOf(figures, places, ytdIndex),
        children: children.map((c) => c.row),
      },
    };
  };

  const built: BuiltRow[] = [
    ...[...roots].sort((a, b) => byName(a.category, b.category)).map(nodeRow),
    ...[...otherLines]
      .sort((a, b) =>
        a.isFloat === b.isFloat ? byName(a, b) : a.isFloat ? 1 : -1,
      )
      .map((line) => lineRow(line, false)),
    ...extraRows.map((extra) => {
      const figures = { months: extra.months };
      return {
        figures,
        row: {
          key: extra.key,
          kind: extra.kind,
          budgetCategoryId: null,
          categoryId: null,
          name: extra.name,
          ...cellsOf(figures, places, ytdIndex),
          children: [],
        },
      };
    }),
  ];

  const sectionFigures = { months: sumMonthly(built.map((b) => b.figures)) };
  return {
    rows: built.map((b) => b.row),
    ...cellsOf(sectionFigures, places, ytdIndex),
  };
}

/** A section's twelve monthly figures, for the net cash flow. */
export function sectionMonthlyFigures(
  lines: readonly AnnualLineInput[],
  extra: readonly { months: AnnualFigure[] }[] = [],
): AnnualFigure[] {
  return sumMonthly([...lines, ...extra]);
}

/** The net cash flow: income less expenses, month by month. */
export function netCells(
  income: AnnualFigure[],
  expense: AnnualFigure[],
  places: number,
  ytdIndex: number | null,
): Pick<AnnualSection, "months" | "total" | "ytd"> {
  const months = income.map((f, i) => differenceOfFigures(f, expense[i]));
  return cellsOf({ months }, places, ytdIndex);
}
