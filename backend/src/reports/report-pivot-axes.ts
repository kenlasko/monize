import {
  addDays,
  endOfMonth,
  endOfQuarter,
  format,
  getQuarter,
  parseISO,
  startOfQuarter,
  startOfWeek,
} from "date-fns";
import { normalizeTagKey, parseTag } from "../tags/tag-key-value.util";
import type { Category } from "../categories/entities/category.entity";
import type { Payee } from "../payees/entities/payee.entity";
import type { Tag } from "../tags/entities/tag.entity";
import type { Transaction } from "../transactions/entities/transaction.entity";
import {
  NO_CATEGORY_GROUP,
  NO_CATEGORY_GROUP_LABEL,
  type CategoryGroupScope,
} from "./category-group-scope";
import {
  PivotField,
  type PivotAxisConfig,
} from "./entities/custom-report.entity";
import type { NetLine } from "./report-net-cells";
import type {
  PivotDrill,
  PivotHeader,
  PivotSpecialKey,
} from "./dto/pivot-result.dto";

/** The subtotal key of a category with descendants. */
export const SUBTOTAL_PREFIX = "tree:";
/** The key of the header for a line with nothing on an axis (no tag, no value). */
export const NONE_KEY = "none";

/** What an axis knows of one key, gathered as lines are read. */
interface KeyInfo {
  label: string;
  special?: PivotSpecialKey;
  color?: string;
  drill?: PivotDrill;
  /** Time keys sort by key, so a label sort is chronological. */
  sortKey?: string;
}

/**
 * The configuration of an axis one field groups by. Income and expenses is
 * laid over category axes by `createIncomeExpenseAxis`.
 */
export type FieldAxisConfig = Omit<PivotAxisConfig, "field"> & {
  field: Exclude<PivotField, PivotField.INCOME_EXPENSE>;
};

/** The context an axis reads labels and ancestry from. */
export interface PivotAxisContext {
  categoryMap: ReadonlyMap<string, Category>;
  payeeMap: ReadonlyMap<string, Payee>;
  groupScope?: CategoryGroupScope;
  /** A transfer measure's lines with no category are "No category". */
  transferMeasure: boolean;
  /**
   * Every tag of each transaction and split line, read apart from a tag
   * filter that left the loaded rows only the tags it named. A Tag key axis
   * reads it when present; a Tag axis always reads the loaded tags.
   */
  allTags?: LineTagIndex;
}

/** Each transaction's and split line's tags, by their ids. */
export interface LineTagIndex {
  byTransaction: ReadonlyMap<string, readonly Tag[]>;
  bySplit: ReadonlyMap<string, readonly Tag[]>;
}

/**
 * What an axis reads of a row to place it by account or period: all a sale of
 * securities has (`report-realized-sales.ts`).
 */
export interface PivotPlace {
  accountId: string;
  account?: { name?: string; accountType?: string } | null;
  transactionDate: string;
}

/** The fields a {@link PivotPlace} has a header on. */
const PLACE_FIELDS: readonly PivotField[] = [
  PivotField.ACCOUNT,
  PivotField.ACCOUNT_TYPE,
  PivotField.YEAR,
  PivotField.QUARTER,
  PivotField.MONTH,
  PivotField.WEEK,
];

export const isPlaceField = (field: PivotField): boolean =>
  PLACE_FIELDS.includes(field);

const ymd = (date: Date) => format(date, "yyyy-MM-dd");

/**
 * The tags a line sits under: the row's own plus its split line's, from
 * `index` when given, else as loaded.
 */
export function lineTags(
  tx: Transaction,
  line: NetLine,
  index?: LineTagIndex,
): Tag[] {
  const own = index ? index.byTransaction.get(tx.id) : tx.tags;
  const split = index
    ? line.split
      ? index.bySplit.get(line.split.id)
      : undefined
    : line.split?.tags;
  const tags = [...(own ?? [])];
  for (const tag of split ?? []) {
    if (!tags.some((t) => t.id === tag.id)) tags.push(tag);
  }
  return tags;
}

/**
 * One pivot axis: the keys each line sits under, and, once every line is
 * read, its headers in display order.
 */
export interface PivotAxis {
  readonly config: PivotAxisConfig;
  /** Whether a posting can sit under several of this axis's headers. */
  readonly overlapping: boolean;
  /**
   * The keys `line` of `tx` sits under. A category line sits under its own
   * category and the subtotal of each ancestor and of itself; a tag line
   * under each of its tags. Never empty: a line with nothing on the axis
   * sits under its "none" header.
   */
  keysOf(tx: Transaction, line: NetLine): string[];
  /**
   * The headers in display order, siblings ordered by `compare`. A category
   * with postings under its descendants is a subtotal, followed by its own
   * postings (when it has any) and its children; one without is a plain row.
   */
  headers(compare: (a: PivotHeader, b: PivotHeader) => number): PivotHeader[];
  /** The key a header's label sort compares: a period sorts by its key. */
  sortKeyOf(header: PivotHeader): string;
}

/** An axis one field groups by. */
export interface PivotFieldAxis extends PivotAxis {
  /** The keys a row sits under by its account or date ({@link isPlaceField} fields only). */
  placeKeysOf(place: PivotPlace): string[];
}

/**
 * A pivot axis for one execution. Its indexes are locals of this call, so
 * every report run builds its own and nothing outlives the request.
 */
export function createPivotAxis(
  config: FieldAxisConfig,
  ctx: PivotAxisContext,
): PivotFieldAxis {
  const info = new Map<string, KeyInfo>();
  /** Category id -> its child category ids that hold postings. */
  const children = new Map<string, Set<string>>();
  /** Categories with postings of their own. */
  const ownCategories = new Set<string>();
  /** Top-level category keys (roots of the tree, or leaves without a parent). */
  const roots = new Set<string>();
  const normalizedTagKey =
    config.field === PivotField.TAG_KEY && config.tagKey
      ? config.tagKey.trim().toLowerCase()
      : null;

  function keysOf(tx: Transaction, line: NetLine): string[] {
    switch (config.field) {
      case PivotField.CATEGORY:
        return categoryKeys(line.category);
      case PivotField.CATEGORY_GROUP:
        return [categoryGroupKey(line.category)];
      case PivotField.PAYEE:
        return [payeeKey(tx)];
      case PivotField.TAG:
        return tagKeys(lineTags(tx, line));
      case PivotField.TAG_KEY:
        return tagValueKeys(lineTags(tx, line, ctx.allTags));
      default:
        return placeKeysOf(tx);
    }
  }

  function placeKeysOf(place: PivotPlace): string[] {
    switch (config.field) {
      case PivotField.ACCOUNT:
        return [accountKey(place)];
      case PivotField.ACCOUNT_TYPE:
        return [accountTypeKey(place)];
      case PivotField.YEAR:
      case PivotField.QUARTER:
      case PivotField.MONTH:
      case PivotField.WEEK:
        return [timeKey(place.transactionDate)];
      default:
        throw new Error(`No place on a ${config.field} axis`);
    }
  }

  function remember(key: string, make: () => KeyInfo): void {
    if (!info.has(key)) info.set(key, make());
  }

  function categoryKeys(categoryKey: string): string[] {
    const category = ctx.categoryMap.get(categoryKey);
    if (!category) {
      // No category, or one no longer in the tree: a leaf at the top.
      roots.add(categoryKey);
      remember(categoryKey, () =>
        categoryKey === "uncategorized"
          ? ctx.transferMeasure
            ? { label: "No category", special: "noCategory" }
            : {
                label: "Uncategorized",
                special: "uncategorized",
                drill: { categoryId: "uncategorized" },
              }
          : { label: categoryKey, drill: { categoryId: categoryKey } },
      );
      return [categoryKey];
    }
    ownCategories.add(category.id);
    const keys = [category.id, `${SUBTOTAL_PREFIX}${category.id}`];
    rememberCategory(category);
    // Walk up the tree, guarding against a cycle a bad import could leave.
    const seen = new Set<string>([category.id]);
    let current = category;
    while (current.parentId) {
      const parent = ctx.categoryMap.get(current.parentId);
      if (!parent || seen.has(parent.id)) break;
      seen.add(parent.id);
      let kids = children.get(parent.id);
      if (!kids) {
        kids = new Set();
        children.set(parent.id, kids);
      }
      kids.add(current.id);
      rememberCategory(parent);
      keys.push(`${SUBTOTAL_PREFIX}${parent.id}`);
      current = parent;
    }
    roots.add(current.id);
    return keys;
  }

  function rememberCategory(category: Category): void {
    const make = (): KeyInfo => ({
      label: category.name,
      color: category.color || undefined,
      drill: { categoryId: category.id },
    });
    remember(category.id, make);
    remember(`${SUBTOTAL_PREFIX}${category.id}`, make);
  }

  function categoryGroupKey(categoryKey: string): string {
    const scope = ctx.groupScope;
    const key = scope ? scope.keyOf(categoryKey) : NO_CATEGORY_GROUP;
    remember(key, () =>
      key === NO_CATEGORY_GROUP
        ? {
            label: NO_CATEGORY_GROUP_LABEL,
            special: "noGroup",
            drill: { categoryGroupId: NO_CATEGORY_GROUP },
          }
        : {
            label: scope?.nameOf(key) ?? NO_CATEGORY_GROUP_LABEL,
            drill: { categoryGroupId: key },
          },
    );
    return key;
  }

  function payeeKey(tx: Transaction): string {
    const key =
      tx.payeeId ?? (tx.payeeName ? `name:${tx.payeeName}` : NONE_KEY);
    remember(key, () => {
      if (key === NONE_KEY) return { label: "Unknown", special: "noPayee" };
      const payee = tx.payeeId ? ctx.payeeMap.get(tx.payeeId) : undefined;
      return {
        label: payee?.name || tx.payeeName || "Unknown",
        ...(tx.payeeId ? { drill: { payeeId: tx.payeeId } } : {}),
      };
    });
    return key;
  }

  function accountKey(tx: PivotPlace): string {
    const key = tx.accountId;
    remember(key, () => ({
      label: tx.account?.name ?? key,
      drill: { accountIds: [key] },
    }));
    return key;
  }

  function accountTypeKey(tx: PivotPlace): string {
    const key = tx.account?.accountType ?? "OTHER";
    remember(key, () => ({ label: key, drill: { accountIds: [] } }));
    // Every account of the type the report read, for the register's filter.
    const ids = info.get(key)?.drill?.accountIds;
    if (ids && !ids.includes(tx.accountId)) ids.push(tx.accountId);
    return key;
  }

  function tagKeys(tags: readonly Tag[]): string[] {
    if (tags.length === 0) {
      remember(NONE_KEY, () => ({
        label: "Untagged",
        special: "untagged",
      }));
      return [NONE_KEY];
    }
    return tags.map((tag) => {
      remember(tag.id, () => ({
        label: tag.name,
        color: tag.color ?? undefined,
        drill: { tagIds: [tag.id], tagNames: [tag.name] },
      }));
      return tag.id;
    });
  }

  /**
   * The values of the axis's key among `tags`, one header per value however
   * many tags spell it (`Project:Trip A`, `project: Trip A`), compared
   * case-insensitively. A line with no tag of the key, or only a valueless
   * one (`Project:`), sits under the "no value" header.
   */
  function tagValueKeys(tags: readonly Tag[]): string[] {
    const keys = new Set<string>();
    for (const tag of tags) {
      if (normalizeTagKey(tag.name) !== normalizedTagKey) continue;
      const { value } = parseTag(tag.name);
      if (value === null) continue;
      const key = `value:${value.toLowerCase()}`;
      remember(key, () => ({
        label: value,
        drill: { tagIds: [], tagNames: [] },
      }));
      const drill = info.get(key)?.drill;
      if (drill?.tagIds && !drill.tagIds.includes(tag.id)) {
        drill.tagIds.push(tag.id);
        drill.tagNames?.push(tag.name);
      }
      keys.add(key);
    }
    if (keys.size === 0) {
      remember(NONE_KEY, () => ({
        label: "No value",
        special: "noValue",
      }));
      return [NONE_KEY];
    }
    return [...keys];
  }

  function timeKey(transactionDate: string): string {
    const date = parseISO(transactionDate);
    let key: string;
    let label: string;
    let start: Date;
    let end: Date;
    switch (config.field) {
      case PivotField.YEAR:
        key = format(date, "yyyy");
        label = key;
        start = parseISO(`${key}-01-01`);
        end = parseISO(`${key}-12-31`);
        break;
      case PivotField.QUARTER: {
        const quarter = getQuarter(date);
        key = `${format(date, "yyyy")}-Q${quarter}`;
        label = `Q${quarter} ${format(date, "yyyy")}`;
        start = startOfQuarter(date);
        end = endOfQuarter(date);
        break;
      }
      case PivotField.MONTH:
        key = format(date, "yyyy-MM");
        label = format(date, "MMM yyyy");
        start = parseISO(`${key}-01`);
        end = endOfMonth(start);
        break;
      default:
        start = startOfWeek(date);
        key = ymd(start);
        label = `Week of ${format(start, "MMM d, yyyy")}`;
        end = addDays(start, 6);
        break;
    }
    remember(key, () => ({
      label,
      sortKey: key,
      drill: { startDate: ymd(start), endDate: ymd(end) },
    }));
    return key;
  }

  function headers(
    compare: (a: PivotHeader, b: PivotHeader) => number,
  ): PivotHeader[] {
    if (config.field !== PivotField.CATEGORY) {
      return [...info.keys()].map((key) => headerOf(key, 0)).sort(compare);
    }
    const out: PivotHeader[] = [];
    const visit = (id: string, depth: number): PivotHeader => {
      const kids = children.get(id);
      if (!kids || kids.size === 0) return headerOf(id, depth);
      return headerOf(`${SUBTOTAL_PREFIX}${id}`, depth);
    };
    // A parent's own postings lead its children, which follow in order.
    const emit = (headers: PivotHeader[], own?: PivotHeader) => {
      const ordered = [...(own ? [own] : []), ...headers.sort(compare)];
      for (const header of ordered) {
        out.push(header);
        if (!header.subtotal) continue;
        const id = header.key.slice(SUBTOTAL_PREFIX.length);
        const kids = [...(children.get(id) ?? [])].map((kid) =>
          visit(kid, header.depth + 1),
        );
        emit(
          kids,
          ownCategories.has(id)
            ? { ...headerOf(id, header.depth + 1), own: true }
            : undefined,
        );
      }
    };
    emit([...roots].map((id) => visit(id, 0)));
    return out;
  }

  function headerOf(key: string, depth: number): PivotHeader {
    const known = info.get(key) ?? { label: key };
    return {
      key,
      label: known.label,
      depth,
      ...(key.startsWith(SUBTOTAL_PREFIX) ? { subtotal: true as const } : {}),
      ...(known.special ? { special: known.special } : {}),
      ...(known.color ? { color: known.color } : {}),
      ...(known.drill ? { drill: known.drill } : {}),
    };
  }

  function sortKeyOf(header: PivotHeader): string {
    return info.get(header.key)?.sortKey ?? header.label;
  }

  return {
    config,
    overlapping:
      config.field === PivotField.TAG || config.field === PivotField.TAG_KEY,
    keysOf,
    placeKeysOf,
    headers,
    sortKeyOf,
  };
}
