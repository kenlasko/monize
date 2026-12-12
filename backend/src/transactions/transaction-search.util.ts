import { primaryAttachmentSql } from "../attachments/primary-attachment.util";
import { attachmentReachableFromTransactionSql } from "../attachments/attachment-parent";
import {
  investmentLinkedSplitExclusion,
  investmentLinkedTransactionExclusion,
} from "../common/investment-filter.util";
import type { SearchTerm } from "./transaction-search-query.util";

/**
 * The SQL of the Transactions search (docs/specs/advanced-search.md).
 *
 * `buildTransactionSearchWhere` turns parsed terms into one WHERE condition.
 * A bare term matches across every user-visible field -- payee, category,
 * amount, description, reference number, split memo, tag -- and a qualified
 * term reads only its own field. Relational fields are matched through
 * EXISTS subqueries, so a caller that aggregates (SUM/COUNT) never gets
 * inflated rows from extra joins.
 *
 * A search surface never builds the clause itself: `applyTransactionSearch`
 * is the one door (INV-SEARCH-001), and a search string is escaped here,
 * once.
 */

/** Escapes LIKE metacharacters; shared with other modules' LIKE filters (email receipts, warranties, attachments, trade listings). */
export function escapeLikePattern(input: string): string {
  return input.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

/**
 * A LIKE pattern matching `value` anywhere in the column: the value escaped
 * once (escapeLikePattern) and wrapped in `%`. The one place in the
 * transactions and reports modules a contains pattern is built
 * (INV-SEARCH-001): the search builder and the tag-key filter bind what it
 * returns, and transaction-search.guard.spec.ts fails a `%` wrapped around
 * a value anywhere else in those two modules.
 */
export function containsLikePattern(value: string): string {
  return `%${escapeLikePattern(value)}%`;
}

/**
 * The row a search term is evaluated against (plan section 4.4).
 *
 * - `transaction`: a split field matches when ANY of the transaction's
 *   splits matches, independently per term, so two terms can be satisfied by
 *   different splits and a negated term excludes the transaction if any
 *   split matches.
 * - `split`: the query's rows are split lines (a split joined under
 *   `splits`); a split field reads that row's split only, as the joined-alias
 *   clause always has.
 */
export type SearchGrain = "transaction" | "split";

export interface SearchClauseOptions {
  /** Alias of the parent transaction in the surrounding query. */
  transaction: string;
  /** Alias of the joined split; required at `split` grain. */
  splits?: string;
  grain: SearchGrain;
  /** Prefix of every bound parameter; unique per call within one query. */
  paramPrefix: string;
}

export interface SearchClause {
  sql: string;
  params: Record<string, unknown>;
}

/** The alias each split subquery binds its `transaction_splits` row to. */
const SPLIT_ROW = "search_sx";

/**
 * A reference number normalised for an exact match (plan section 4.3):
 * trimmed, lower-cased, one leading `#` dropped, and leading zeros dropped
 * from an all-digit value (keeping a single `0`). `referenceKeySql` is the
 * same function in SQL; the integration spec pins the two equal.
 */
export function referenceKey(value: string): string {
  let key = value.trim().toLowerCase();
  if (key.startsWith("#")) key = key.slice(1);
  if (/^[0-9]+$/.test(key)) key = key.replace(/^0+/, "") || "0";
  return key;
}

export function referenceKeySql(column: string): string {
  const stripped = `regexp_replace(lower(btrim(${column})), '^#', '')`;
  return (
    `(CASE WHEN ${stripped} ~ '^[0-9]+$' ` +
    `THEN COALESCE(NULLIF(ltrim(${stripped}, '0'), ''), '0') ` +
    `ELSE ${stripped} END)`
  );
}

/** Turns a `*` glob into an anchored ILIKE pattern, escaping everything else. */
function globPattern(value: string): string {
  return value.split("*").map(escapeLikePattern).join("%");
}

/** Builds the SQL of one search; `next` names its parameters. */
class ClauseContext {
  readonly params: Record<string, unknown> = {};
  private counter = 0;

  constructor(readonly options: SearchClauseOptions) {
    if (options.grain === "split" && !options.splits) {
      throw new Error("A split-grain search needs the joined split alias");
    }
  }

  get t(): string {
    return this.options.transaction;
  }

  bind(value: unknown): string {
    const name = `${this.options.paramPrefix}${this.counter}`;
    this.counter += 1;
    this.params[name] = value;
    return `:${name}`;
  }

  splitExists(conditions: string[]): string | null {
    return splitExistsSql(this.options, conditions);
  }
}

/**
 * One subquery over the split rows the grain allows, holding every split
 * condition of a term (written against `search_sx`), so a term never
 * inflates an aggregate. Null when there are no conditions.
 */
export function splitExistsSql(
  options: Pick<SearchClauseOptions, "transaction" | "splits" | "grain">,
  conditions: string[],
): string | null {
  if (conditions.length === 0) return null;
  const correlation =
    options.grain === "transaction"
      ? `${SPLIT_ROW}.transaction_id = ${options.transaction}.id`
      : `${SPLIT_ROW}.id = ${options.splits}.id`;
  return `EXISTS (SELECT 1 FROM transaction_splits ${SPLIT_ROW} WHERE ${correlation} AND (${conditions.join(" OR ")}))`;
}

/**
 * A text matcher: given a column expression, the condition the term's op
 * puts on it. Each one binds its own parameter once and reuses it.
 */
type TextMatch = (column: string) => string;

function valueMatch(
  ctx: ClauseContext,
  op: SearchTerm["op"],
  value: string,
): TextMatch {
  if (op === "exact") {
    const param = ctx.bind(escapeLikePattern(value.trim()));
    return (column) => `btrim(${column}) ILIKE ${param}`;
  }
  if (op === "glob") {
    const param = ctx.bind(globPattern(value));
    return (column) => `${column} ILIKE ${param}`;
  }
  const param = ctx.bind(containsLikePattern(value));
  return (column) => `${column} ILIKE ${param}`;
}

/**
 * The term's matcher; a value list (`f:="a"|"b"`) matches a column when any
 * alternative does, so every arm of the field reads the whole list.
 */
function textMatch(ctx: ClauseContext, term: SearchTerm): TextMatch {
  if (!term.values) return valueMatch(ctx, term.op, term.value);
  const matches = term.values.map((value) => valueMatch(ctx, term.op, value));
  return (column) => `(${matches.map((match) => match(column)).join(" OR ")})`;
}

/** Joins arms into one condition; split arms go through one subquery. */
function anyOf(
  ctx: ClauseContext,
  rowArms: string[],
  splitArms: string[],
): string {
  const arms = [...rowArms];
  const splits = ctx.splitExists(splitArms);
  if (splits) arms.push(splits);
  return arms.length === 1 ? arms[0] : `(${arms.join(" OR ")})`;
}

// The arm partition of plan section 4.2. Each is a function of the matcher
// so contains, exact and glob share one list of columns.

function payeeArms(ctx: ClauseContext, match: TextMatch): string {
  const t = ctx.t;
  return anyOf(
    ctx,
    [
      match(`${t}.payeeName`),
      `EXISTS (SELECT 1 FROM payees search_p WHERE search_p.id = ${t}.payee_id AND ${match("search_p.name")})`,
      // A transfer leg with a blank payee displays "Transfer to/from
      // <counterpart>" (issue #1214), so the counterpart account's name is
      // payee text. Restricted to transfer legs, as in the clause above.
      `EXISTS (SELECT 1 FROM transactions search_lt JOIN accounts search_la ON search_la.id = search_lt.account_id WHERE search_lt.id = ${t}.linked_transaction_id AND ${t}.is_transfer = true AND ${match("search_la.name")})`,
    ],
    [],
  );
}

function memoArms(ctx: ClauseContext, match: TextMatch): string {
  return anyOf(
    ctx,
    [match(`${ctx.t}.description`)],
    [match(`${SPLIT_ROW}.memo`)],
  );
}

function categoryArms(ctx: ClauseContext, match: TextMatch): string {
  return anyOf(
    ctx,
    [
      `EXISTS (SELECT 1 FROM categories search_c WHERE search_c.id = ${ctx.t}.category_id AND ${match("search_c.name")})`,
    ],
    [
      `EXISTS (SELECT 1 FROM categories search_sc WHERE search_sc.id = ${SPLIT_ROW}.category_id AND ${match("search_sc.name")})`,
    ],
  );
}

/**
 * The ids of every category whose EFFECTIVE group name matches: its own
 * group, else the nearest ancestor's (`category-effective.util.ts`). The walk
 * runs top-down from the categories whose own group matches, descending only
 * into children with no group of their own, so each id it reaches inherits
 * from the anchor above it; the depth cap guards a cyclic parent chain.
 *
 * The set is uncorrelated: it names no column of the outer row, so PostgreSQL
 * builds it once per query and probes it per row, rather than re-walking the
 * tree inside an EXISTS for every transaction and split line.
 *
 * It carries its own owner predicate, because row-level security is defence
 * in depth and `RLS_MODE=off` is the default
 * (docs/row-level-security-contract.md): each row of the set is a
 * `(user_id, id)` pair, the anchor's group and category share an owner, the
 * walk descends only into children of the same owner, and the probe pairs the
 * category with the OUTER transaction's owner. So a category matches only for
 * a row its own owner owns, whoever searches: a delegate reading an owner's
 * joint account matches the owner's categories (the rows are the owner's),
 * as the correlated arms above do by following the row's own foreign key.
 * The owner comes from the row rather than from the caller's id, which would
 * be the delegate's on a joint register and match none of the owner's groups.
 */
function effectiveGroupCategoryIdsSql(match: TextMatch): string {
  return (
    `WITH RECURSIVE search_eg(user_id, id, depth) AS (` +
    `SELECT search_eg_c.user_id, search_eg_c.id, 0 FROM categories search_eg_c JOIN category_groups search_eg_g ON search_eg_g.id = search_eg_c.category_group_id AND search_eg_g.user_id = search_eg_c.user_id WHERE ${match("search_eg_g.name")} ` +
    `UNION ALL ` +
    `SELECT search_eg_k.user_id, search_eg_k.id, search_eg_p.depth + 1 FROM search_eg search_eg_p JOIN categories search_eg_k ON search_eg_k.parent_id = search_eg_p.id AND search_eg_k.user_id = search_eg_p.user_id WHERE search_eg_k.category_group_id IS NULL AND search_eg_p.depth < 20) ` +
    `SELECT search_eg.user_id, search_eg.id FROM search_eg`
  );
}

function groupArms(ctx: ClauseContext, match: TextMatch): string {
  const ids = effectiveGroupCategoryIdsSql(match);
  const owner = `${ctx.t}.user_id`;
  return anyOf(
    ctx,
    [`(${owner}, ${ctx.t}.category_id) IN (${ids})`],
    [`(${owner}, ${SPLIT_ROW}.category_id) IN (${ids})`],
  );
}

function tagArms(ctx: ClauseContext, match: TextMatch): string {
  return anyOf(
    ctx,
    [
      `EXISTS (SELECT 1 FROM transaction_tags search_tt JOIN tags search_tg ON search_tg.id = search_tt.tag_id WHERE search_tt.transaction_id = ${ctx.t}.id AND ${match("search_tg.name")})`,
    ],
    [
      `EXISTS (SELECT 1 FROM transaction_split_tags search_stt JOIN tags search_stg ON search_stg.id = search_stt.tag_id WHERE search_stt.transaction_split_id = ${SPLIT_ROW}.id AND ${match("search_stg.name")})`,
    ],
  );
}

function accountArms(ctx: ClauseContext, match: TextMatch): string {
  return `EXISTS (SELECT 1 FROM accounts search_a WHERE search_a.id = ${ctx.t}.account_id AND ${match("search_a.name")})`;
}

function referenceCondition(ctx: ClauseContext, term: SearchTerm): string {
  const column = `${ctx.t}.referenceNumber`;
  if (term.op === "exact") {
    const keys = (term.values ?? [term.value]).map(
      (value) =>
        `${referenceKeySql(column)} = ${ctx.bind(referenceKey(value))}`,
    );
    return keys.length === 1 ? keys[0] : `(${keys.join(" OR ")})`;
  }
  return textMatch(ctx, term)(column);
}

/** Today's single-term clause, per bare term (INV-SEARCH-002). */
function anyCondition(ctx: ClauseContext, term: SearchTerm): string {
  const t = ctx.t;
  const s = SPLIT_ROW;
  const p = ctx.bind(containsLikePattern(term.value.trim()));
  const rowArms = [
    `${t}.description ILIKE ${p}`,
    `${t}.payeeName ILIKE ${p}`,
    `${t}.referenceNumber ILIKE ${p}`,
    `CAST(${t}.amount AS TEXT) ILIKE ${p}`,
  ];
  const splitArms = [
    `${s}.memo ILIKE ${p}`,
    `CAST(${s}.amount AS TEXT) ILIKE ${p}`,
  ];

  const amount = term.interpreted?.amount ?? null;
  if (amount !== null) {
    // Absolute value, so a pasted statement figure finds either sign.
    const ap = ctx.bind(Math.abs(amount));
    rowArms.push(`ABS(${t}.amount) = CAST(${ap} AS numeric)`);
    splitArms.push(`ABS(${s}.amount) = CAST(${ap} AS numeric)`);
  }
  const date = term.interpreted?.date ?? null;
  if (date !== null) {
    rowArms.push(`${t}.transactionDate = CAST(${ctx.bind(date)} AS date)`);
  }

  rowArms.push(
    `EXISTS (SELECT 1 FROM payees search_p WHERE search_p.id = ${t}.payee_id AND search_p.name ILIKE ${p})`,
    `EXISTS (SELECT 1 FROM transactions search_lt JOIN accounts search_la ON search_la.id = search_lt.account_id WHERE search_lt.id = ${t}.linked_transaction_id AND ${t}.is_transfer = true AND search_la.name ILIKE ${p})`,
    `EXISTS (SELECT 1 FROM categories search_c WHERE search_c.id = ${t}.category_id AND search_c.name ILIKE ${p})`,
    `EXISTS (SELECT 1 FROM transaction_tags search_tt JOIN tags search_tg ON search_tg.id = search_tt.tag_id WHERE search_tt.transaction_id = ${t}.id AND search_tg.name ILIKE ${p})`,
  );
  splitArms.push(
    `EXISTS (SELECT 1 FROM categories search_sc WHERE search_sc.id = ${s}.category_id AND search_sc.name ILIKE ${p})`,
    `EXISTS (SELECT 1 FROM transaction_split_tags search_stt JOIN tags search_stg ON search_stg.id = search_stt.tag_id WHERE search_stt.transaction_split_id = ${s}.id AND search_stg.name ILIKE ${p})`,
  );
  return anyOf(ctx, rowArms, splitArms);
}

const STATUS_VALUES: Readonly<Record<string, string>> = {
  cleared: "CLEARED",
  reconciled: "RECONCILED",
  unreconciled: "UNRECONCILED",
  void: "VOID",
};

/**
 * A transaction with no category: an ordinary row with none, or a split with
 * a non-transfer line with none. Investment-linked rows and lines are never
 * uncategorised. The category filter's `uncategorized` pseudo-id states the
 * same predicate inline in three services; folding those onto this one is a
 * follow-up recorded in the plan's scope cuts, not part of the search work.
 */
export function uncategorizedSql(
  options: Pick<SearchClauseOptions, "transaction" | "splits" | "grain">,
): string {
  const t = options.transaction;
  const splitLine = splitExistsSql(options, [
    `(${SPLIT_ROW}.category_id IS NULL AND ${SPLIT_ROW}.transfer_account_id IS NULL AND ${investmentLinkedSplitExclusion(SPLIT_ROW)})`,
  ]);
  return (
    `((${t}.category_id IS NULL AND ${t}.is_split = false AND ${t}.is_transfer = false AND ${investmentLinkedTransactionExclusion(t)})` +
    ` OR (${t}.is_split = true AND ${t}.is_transfer = false AND ${splitLine}))`
  );
}

/**
 * A transaction with at least one primary attachment: its own, or a document
 * of a warranty linked to it (`attachmentReachableFromTransactionSql`).
 */
export function hasAttachmentSql(transactionAlias: string): string {
  return `EXISTS (SELECT 1 FROM transaction_attachments search_ta WHERE ${attachmentReachableFromTransactionSql("search_ta", `${transactionAlias}.id`)} AND ${primaryAttachmentSql("search_ta")})`;
}

/**
 * A transaction with at least one unarchived warranty linked to it; the
 * register's `warrantyCount` counts the same rows.
 */
export function hasWarrantySql(transactionAlias: string): string {
  return `EXISTS (SELECT 1 FROM warranties search_w WHERE search_w.transaction_id = ${transactionAlias}.id AND search_w.archived_at IS NULL)`;
}

function enumCondition(ctx: ClauseContext, term: SearchTerm): string {
  const t = ctx.t;
  if (term.field === "status") {
    return `${t}.status = ${ctx.bind(STATUS_VALUES[term.value])}`;
  }
  if (term.field === "is") {
    // A transfer is a whole transfer row or a split's transfer line, the
    // register's Transfers filter's two arms (INV-REPORT-006); at split grain
    // only the transfer line of a split matches, so only it hydrates.
    if (term.value === "transfer") {
      return anyOf(
        ctx,
        [`${t}.is_transfer = true`],
        [`${SPLIT_ROW}.transfer_account_id IS NOT NULL`],
      );
    }
    if (term.value === "split") return `${t}.is_split = true`;
    if (term.value === "provisional") {
      return `${t}.amount_is_provisional = true`;
    }
    return uncategorizedSql(ctx.options);
  }
  switch (term.value) {
    case "attachment":
      return hasAttachmentSql(t);
    case "warranty":
      return hasWarrantySql(t);
    case "ref":
      return `NULLIF(btrim(${t}.referenceNumber), '') IS NOT NULL`;
    case "memo":
      return anyOf(
        ctx,
        [`NULLIF(btrim(${t}.description), '') IS NOT NULL`],
        [`NULLIF(btrim(${SPLIT_ROW}.memo), '') IS NOT NULL`],
      );
    default:
      return anyOf(
        ctx,
        [
          `EXISTS (SELECT 1 FROM transaction_tags search_tt WHERE search_tt.transaction_id = ${t}.id)`,
        ],
        [
          `EXISTS (SELECT 1 FROM transaction_split_tags search_stt WHERE search_stt.transaction_split_id = ${SPLIT_ROW}.id)`,
        ],
      );
  }
}

const COMPARATORS: Readonly<Record<string, string>> = {
  gt: ">",
  gte: ">=",
  lt: "<",
  lte: "<=",
};

/**
 * Amount and date. An amount's equality reads the total and the split
 * lines; every comparison reads the total only (plan decision 8). Both
 * compare magnitude.
 */
function valueCondition(ctx: ClauseContext, term: SearchTerm): string {
  const t = ctx.t;
  const isAmount = term.field === "amount";
  const cast = isAmount ? "numeric" : "date";
  const column = isAmount ? `ABS(${t}.amount)` : `${t}.transactionDate`;
  const value = (v: string) =>
    `CAST(${ctx.bind(isAmount ? Number(v) : v)} AS ${cast})`;

  if (term.op === "eq") {
    const target = value(term.value);
    if (!isAmount) return `${column} = ${target}`;
    return anyOf(
      ctx,
      [`${column} = ${target}`],
      [`ABS(${SPLIT_ROW}.amount) = ${target}`],
    );
  }
  if (term.op === "between") {
    return `${column} BETWEEN ${value(term.value)} AND ${value(term.valueTo as string)}`;
  }
  return `${column} ${COMPARATORS[term.op]} ${value(term.value)}`;
}

function termCondition(ctx: ClauseContext, term: SearchTerm): string {
  switch (term.field) {
    case "any":
      return anyCondition(ctx, term);
    case "payee":
      return payeeArms(ctx, textMatch(ctx, term));
    case "memo":
      return memoArms(ctx, textMatch(ctx, term));
    case "cat":
      return categoryArms(ctx, textMatch(ctx, term));
    case "group":
      return groupArms(ctx, textMatch(ctx, term));
    case "tag":
      return tagArms(ctx, textMatch(ctx, term));
    case "account":
      return accountArms(ctx, textMatch(ctx, term));
    case "ref":
      return referenceCondition(ctx, term);
    case "status":
    case "is":
    case "has":
      return enumCondition(ctx, term);
    default:
      return valueCondition(ctx, term);
  }
}

/**
 * The WHERE condition of a parsed search: every applicable term AND-ed.
 * Each term is wrapped in `COALESCE(..., FALSE)` before any `NOT`, so a
 * null column (no description, no split on a left join) reads as "no match"
 * and a negated term keeps the row instead of dropping it as unknown.
 * Returns null when no term applies (a blank string, or only empty terms).
 */
export function buildTransactionSearchWhere(
  terms: readonly SearchTerm[],
  options: SearchClauseOptions,
): SearchClause | null {
  const ctx = new ClauseContext(options);
  const conditions = terms
    .filter((term) => term.ignored !== "empty")
    .map((term) => {
      const condition = `COALESCE(${termCondition(ctx, term)}, FALSE)`;
      return term.negated ? `NOT ${condition}` : condition;
    });
  if (conditions.length === 0) return null;
  return { sql: `(${conditions.join(" AND ")})`, params: ctx.params };
}

/**
 * Where an investment search is applied: the investment transaction's alias
 * and the prefix of its bound parameters.
 */
export interface InvestmentSearchClauseOptions {
  /** Alias of `investment_transactions` in the surrounding query. */
  investment: string;
  /** Prefix of every bound parameter; unique per call within one query. */
  paramPrefix: string;
}

/** A security's symbol or name, the two ways a trade's security is written. */
function securityArms(ctx: ClauseContext, match: TextMatch): string {
  return `EXISTS (SELECT 1 FROM securities search_s WHERE search_s.id = ${ctx.t}.security_id AND (${match("search_s.symbol")} OR ${match("search_s.name")}))`;
}

/**
 * The action, as text: `investment_transactions.action` is the PostgreSQL enum
 * `investment_action`, which has no `ILIKE` and no `btrim`, so it is cast.
 * Read both as stored (`CAPITAL_GAIN`) and with its underscores as spaces
 * (`CAPITAL GAIN`), so `action:"capital gain"` finds what the register's
 * English label names.
 */
function actionArms(t: string, match: TextMatch): string {
  return `(${match(`${t}.action::text`)} OR ${match(`replace(${t}.action::text, '_', ' ')`)})`;
}

/**
 * A charge line of the given kinds with a non-zero amount: the Fees/Taxes the
 * register shows (`docs/specs/investment-charges.md`). A zero line charges
 * nothing, so it does not make a row one "with fees".
 */
function chargeLineSql(t: string, kinds: readonly string[]): string {
  const kindList = kinds.map((kind) => `'${kind}'`).join(", ");
  return `EXISTS (SELECT 1 FROM investment_transaction_charges search_ch WHERE search_ch.investment_transaction_id = ${t}.id AND search_ch.user_id = ${t}.user_id AND search_ch.kind IN (${kindList}) AND search_ch.amount > 0)`;
}

/**
 * A bare term on the investment register: the security's symbol and name,
 * the action (its code, see `actionArms`), the memo; read as an amount, the total, the quantity or the
 * price; read as a date, the trade date. The account name is not an arm, for
 * the reason it is not one on the Transactions register (section 4.2): it
 * would return the whole account.
 */
function investmentAnyCondition(ctx: ClauseContext, term: SearchTerm): string {
  const t = ctx.t;
  const p = ctx.bind(containsLikePattern(term.value.trim()));
  const arms = [
    `${t}.description ILIKE ${p}`,
    actionArms(t, (column) => `${column} ILIKE ${p}`),
    `EXISTS (SELECT 1 FROM securities search_s WHERE search_s.id = ${t}.security_id AND (search_s.symbol ILIKE ${p} OR search_s.name ILIKE ${p}))`,
  ];
  const amount = term.interpreted?.amount ?? null;
  if (amount !== null) {
    const ap = `CAST(${ctx.bind(Math.abs(amount))} AS numeric)`;
    arms.push(
      `ABS(${t}.total_amount) = ${ap}`,
      `ABS(${t}.quantity) = ${ap}`,
      `${t}.price = ${ap}`,
    );
  }
  const date = term.interpreted?.date ?? null;
  if (date !== null) {
    arms.push(`${t}.transaction_date = CAST(${ctx.bind(date)} AS date)`);
  }
  return `(${arms.join(" OR ")})`;
}

function investmentEnumCondition(ctx: ClauseContext, term: SearchTerm): string {
  const t = ctx.t;
  if (term.field === "status") {
    return `${t}.status = ${ctx.bind(STATUS_VALUES[term.value])}`;
  }
  switch (term.value) {
    case "fees":
      return chargeLineSql(t, ["FEE"]);
    case "taxes":
      return chargeLineSql(t, ["TAX"]);
    case "charges":
      return chargeLineSql(t, ["FEE", "TAX"]);
    default:
      return `NULLIF(btrim(${t}.description), '') IS NOT NULL`;
  }
}

/** The column each investment value field compares, as a magnitude. */
const INVESTMENT_VALUE_COLUMNS: Readonly<
  Record<string, (t: string) => string>
> = {
  amount: (t) => `ABS(${t}.total_amount)`,
  quantity: (t) => `ABS(${t}.quantity)`,
  price: (t) => `${t}.price`,
  date: (t) => `${t}.transaction_date`,
};

function investmentValueCondition(
  ctx: ClauseContext,
  term: SearchTerm,
): string {
  const isDate = term.field === "date";
  const column = INVESTMENT_VALUE_COLUMNS[term.field](ctx.t);
  const value = (v: string) =>
    `CAST(${ctx.bind(isDate ? v : Number(v))} AS ${isDate ? "date" : "numeric"})`;
  if (term.op === "eq") return `${column} = ${value(term.value)}`;
  if (term.op === "between") {
    return `${column} BETWEEN ${value(term.value)} AND ${value(term.valueTo as string)}`;
  }
  return `${column} ${COMPARATORS[term.op]} ${value(term.value)}`;
}

function investmentTermCondition(ctx: ClauseContext, term: SearchTerm): string {
  switch (term.field) {
    case "any":
      return investmentAnyCondition(ctx, term);
    case "symbol":
      return securityArms(ctx, textMatch(ctx, term));
    case "action":
      return actionArms(ctx.t, textMatch(ctx, term));
    case "memo":
      return textMatch(ctx, term)(`${ctx.t}.description`);
    case "account":
      return accountArms(ctx, textMatch(ctx, term));
    case "status":
    case "has":
      return investmentEnumCondition(ctx, term);
    default:
      return investmentValueCondition(ctx, term);
  }
}

/**
 * The WHERE condition of a parsed investment register search
 * (`parseInvestmentSearch`), every applicable term AND-ed and each wrapped in
 * `COALESCE(..., FALSE)` before any `NOT`, as `buildTransactionSearchWhere`
 * does: a row with no security, quantity or memo reads as "no match", and a
 * negated term keeps it. Every relational arm is an EXISTS, so a term never
 * multiplies a counted row. Null when no term applies.
 */
export function buildInvestmentSearchWhere(
  terms: readonly SearchTerm[],
  options: InvestmentSearchClauseOptions,
): SearchClause | null {
  const ctx = new ClauseContext({
    transaction: options.investment,
    grain: "transaction",
    paramPrefix: options.paramPrefix,
  });
  const conditions = terms
    .filter((term) => term.ignored !== "empty")
    .map((term) => {
      const condition = `COALESCE(${investmentTermCondition(ctx, term)}, FALSE)`;
      return term.negated ? `NOT ${condition}` : condition;
    });
  if (conditions.length === 0) return null;
  return { sql: `(${conditions.join(" AND ")})`, params: ctx.params };
}
