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

/** The context an axis reads labels and ancestry from. */
export interface PivotAxisContext {
  categoryMap: ReadonlyMap<string, Category>;
  payeeMap: ReadonlyMap<string, Payee>;
  groupScope?: CategoryGroupScope;
  /** A transfer measure's lines with no category are "No category". */
  transferMeasure: boolean;
}

const ymd = (date: Date) => format(date, "yyyy-MM-dd");

/** The tags a line sits under: the row's own plus its split line's. */
export function lineTags(tx: Transaction, line: NetLine): Tag[] {
  const tags = [...(tx.tags ?? [])];
  for (const tag of line.split?.tags ?? []) {
    if (!tags.some((t) => t.id === tag.id)) tags.push(tag);
  }
  return tags;
}

/**
 * One pivot axis: the keys each line sits under, and, once every line is
 * read, its headers in display order. Built per execution, never shared.
 */
export class PivotAxis {
  private readonly info = new Map<string, KeyInfo>();
  /** Category id -> its child category ids that hold postings. */
  private readonly children = new Map<string, Set<string>>();
  /** Categories with postings of their own. */
  private readonly ownCategories = new Set<string>();
  /** Top-level category keys (roots of the tree, or leaves without a parent). */
  private readonly roots = new Set<string>();
  private readonly normalizedTagKey: string | null;

  constructor(
    readonly config: PivotAxisConfig,
    private readonly ctx: PivotAxisContext,
  ) {
    this.normalizedTagKey =
      config.field === PivotField.TAG_KEY && config.tagKey
        ? config.tagKey.trim().toLowerCase()
        : null;
  }

  /** Whether a posting can sit under several of this axis's headers. */
  get overlapping(): boolean {
    return (
      this.config.field === PivotField.TAG ||
      this.config.field === PivotField.TAG_KEY
    );
  }

  /**
   * The keys `line` of `tx` sits under. A category line sits under its own
   * category and the subtotal of each ancestor and of itself; a tag line
   * under each of its tags. Never empty: a line with nothing on the axis
   * sits under its "none" header.
   */
  keysOf(tx: Transaction, line: NetLine): string[] {
    switch (this.config.field) {
      case PivotField.CATEGORY:
        return this.categoryKeys(line.category);
      case PivotField.CATEGORY_GROUP:
        return [this.categoryGroupKey(line.category)];
      case PivotField.PAYEE:
        return [this.payeeKey(tx)];
      case PivotField.ACCOUNT:
        return [this.accountKey(tx)];
      case PivotField.ACCOUNT_TYPE:
        return [this.accountTypeKey(tx)];
      case PivotField.TAG:
        return this.tagKeys(lineTags(tx, line));
      case PivotField.TAG_KEY:
        return this.tagValueKeys(lineTags(tx, line));
      case PivotField.YEAR:
      case PivotField.QUARTER:
      case PivotField.MONTH:
      case PivotField.WEEK:
        return [this.timeKey(tx.transactionDate)];
    }
  }

  private remember(key: string, make: () => KeyInfo): void {
    if (!this.info.has(key)) this.info.set(key, make());
  }

  private categoryKeys(categoryKey: string): string[] {
    const category = this.ctx.categoryMap.get(categoryKey);
    if (!category) {
      // No category, or one no longer in the tree: a leaf at the top.
      this.roots.add(categoryKey);
      this.remember(categoryKey, () =>
        categoryKey === "uncategorized"
          ? this.ctx.transferMeasure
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
    this.ownCategories.add(category.id);
    const keys = [category.id, `${SUBTOTAL_PREFIX}${category.id}`];
    this.rememberCategory(category);
    // Walk up the tree, guarding against a cycle a bad import could leave.
    const seen = new Set<string>([category.id]);
    let current = category;
    while (current.parentId) {
      const parent = this.ctx.categoryMap.get(current.parentId);
      if (!parent || seen.has(parent.id)) break;
      seen.add(parent.id);
      let kids = this.children.get(parent.id);
      if (!kids) {
        kids = new Set();
        this.children.set(parent.id, kids);
      }
      kids.add(current.id);
      this.rememberCategory(parent);
      keys.push(`${SUBTOTAL_PREFIX}${parent.id}`);
      current = parent;
    }
    this.roots.add(current.id);
    return keys;
  }

  private rememberCategory(category: Category): void {
    const make = (): KeyInfo => ({
      label: category.name,
      color: category.color || undefined,
      drill: { categoryId: category.id },
    });
    this.remember(category.id, make);
    this.remember(`${SUBTOTAL_PREFIX}${category.id}`, make);
  }

  private categoryGroupKey(categoryKey: string): string {
    const scope = this.ctx.groupScope;
    const key = scope ? scope.keyOf(categoryKey) : NO_CATEGORY_GROUP;
    this.remember(key, () =>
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

  private payeeKey(tx: Transaction): string {
    const key =
      tx.payeeId ?? (tx.payeeName ? `name:${tx.payeeName}` : NONE_KEY);
    this.remember(key, () => {
      if (key === NONE_KEY) return { label: "Unknown", special: "noPayee" };
      const payee = tx.payeeId ? this.ctx.payeeMap.get(tx.payeeId) : undefined;
      return {
        label: payee?.name || tx.payeeName || "Unknown",
        ...(tx.payeeId ? { drill: { payeeId: tx.payeeId } } : {}),
      };
    });
    return key;
  }

  private accountKey(tx: Transaction): string {
    const key = tx.accountId;
    this.remember(key, () => ({
      label: tx.account?.name ?? key,
      drill: { accountIds: [key] },
    }));
    return key;
  }

  private accountTypeKey(tx: Transaction): string {
    const key = tx.account?.accountType ?? "OTHER";
    this.remember(key, () => ({ label: key, drill: { accountIds: [] } }));
    // Every account of the type the report read, for the register's filter.
    const ids = this.info.get(key)?.drill?.accountIds;
    if (ids && !ids.includes(tx.accountId)) ids.push(tx.accountId);
    return key;
  }

  private tagKeys(tags: readonly Tag[]): string[] {
    if (tags.length === 0) {
      this.remember(NONE_KEY, () => ({
        label: "Untagged",
        special: "untagged",
      }));
      return [NONE_KEY];
    }
    return tags.map((tag) => {
      this.remember(tag.id, () => ({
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
  private tagValueKeys(tags: readonly Tag[]): string[] {
    const keys = new Set<string>();
    for (const tag of tags) {
      if (normalizeTagKey(tag.name) !== this.normalizedTagKey) continue;
      const { value } = parseTag(tag.name);
      if (value === null) continue;
      const key = `value:${value.toLowerCase()}`;
      this.remember(key, () => ({
        label: value,
        drill: { tagIds: [], tagNames: [] },
      }));
      const drill = this.info.get(key)?.drill;
      if (drill?.tagIds && !drill.tagIds.includes(tag.id)) {
        drill.tagIds.push(tag.id);
        drill.tagNames?.push(tag.name);
      }
      keys.add(key);
    }
    if (keys.size === 0) {
      this.remember(NONE_KEY, () => ({
        label: "No value",
        special: "noValue",
      }));
      return [NONE_KEY];
    }
    return [...keys];
  }

  private timeKey(transactionDate: string): string {
    const date = parseISO(transactionDate);
    let key: string;
    let label: string;
    let start: Date;
    let end: Date;
    switch (this.config.field) {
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
    this.remember(key, () => ({
      label,
      sortKey: key,
      drill: { startDate: ymd(start), endDate: ymd(end) },
    }));
    return key;
  }

  /**
   * The headers in display order, siblings ordered by `compare`. A category
   * with postings under its descendants is a subtotal, followed by its own
   * postings (when it has any) and its children; one without is a plain row.
   */
  headers(compare: (a: PivotHeader, b: PivotHeader) => number): PivotHeader[] {
    if (this.config.field !== PivotField.CATEGORY) {
      return [...this.info.keys()]
        .map((key) => this.header(key, 0))
        .sort(compare);
    }
    const out: PivotHeader[] = [];
    const visit = (id: string, depth: number): PivotHeader => {
      const kids = this.children.get(id);
      if (!kids || kids.size === 0) return this.header(id, depth);
      return this.header(`${SUBTOTAL_PREFIX}${id}`, depth);
    };
    // A parent's own postings lead its children, which follow in order.
    const emit = (headers: PivotHeader[], own?: PivotHeader) => {
      const ordered = [...(own ? [own] : []), ...headers.sort(compare)];
      for (const header of ordered) {
        out.push(header);
        if (!header.subtotal) continue;
        const id = header.key.slice(SUBTOTAL_PREFIX.length);
        const kids = [...(this.children.get(id) ?? [])].map((kid) =>
          visit(kid, header.depth + 1),
        );
        emit(
          kids,
          this.ownCategories.has(id)
            ? { ...this.header(id, header.depth + 1), own: true }
            : undefined,
        );
      }
    };
    emit([...this.roots].map((id) => visit(id, 0)));
    return out;
  }

  private header(key: string, depth: number): PivotHeader {
    const info = this.info.get(key) ?? { label: key };
    return {
      key,
      label: info.label,
      depth,
      ...(key.startsWith(SUBTOTAL_PREFIX) ? { subtotal: true as const } : {}),
      ...(info.special ? { special: info.special } : {}),
      ...(info.color ? { color: info.color } : {}),
      ...(info.drill ? { drill: info.drill } : {}),
    };
  }

  /** The key a header's label sort compares: a period sorts by its key. */
  sortKeyOf(header: PivotHeader): string {
    return this.info.get(header.key)?.sortKey ?? header.label;
  }
}
